//! Quick-drop converter: drop files on the notch and convert them to another format.
//!
//! - Images (png, jpg, webp, bmp, gif, ico, tiff): directly with the `image` crate.
//! - HEIC/HEIF: through Windows Imaging Component and the Microsoft HEIF codec.
//! - DDS (game textures): read via `image`, written ourselves as BC3/DXT5 with mipmaps.
//! - Audio/video: via ffmpeg if installed (PATH or the default winget locations).
//! - Documents and spreadsheets: see `documents.rs`.
//!
//! Output goes next to the original; if the name exists, " (1)", " (2)" ΓÇª is appended.
//! Originals are never modified.

use std::fs::File;
use std::io::BufWriter;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::codecs::webp::WebPEncoder;
use image::{DynamicImage, ImageFormat};
use serde::Serialize;
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::GENERIC_READ;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, IWICBitmapSource, IWICImagingFactory, IWICPalette, WICBitmapDitherTypeNone,
    WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnLoad, GUID_WICPixelFormat32bppRGBA,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};

const IMAGE_IN: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "ico", "tif", "tiff", "dds", "tga", "heic", "heif"];
const AUDIO_IN: &[&str] = &["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "wma"];
const VIDEO_IN: &[&str] = &["mp4", "mov", "mkv", "avi", "webm", "wmv", "m4v"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    path: String,
    name: String,
    /// "image" | "audio" | "video" | "document" | "table" | "other"
    kind: &'static str,
    ext: String,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    files: Vec<FileInfo>,
    ffmpeg: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Converted {
    input: String,
    output: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub fn convert_probe(paths: Vec<String>) -> Probe {
    let files = paths
        .into_iter()
        .filter_map(|p| {
            let path = PathBuf::from(&p);
            let meta = std::fs::metadata(&path).ok().filter(|m| m.is_file())?;
            let ext = extension(&path);
            Some(FileInfo {
                name: path.file_name()?.to_string_lossy().into_owned(),
                kind: kind_of(&ext),
                ext,
                size: meta.len(),
                path: p,
            })
        })
        .collect();
    Probe { files, ffmpeg: ffmpeg().is_some() }
}

/// `quality`: 1ΓÇô100 (only matters for JPEG and lossy audio/video).
/// `max_size`: optional longest image edge in px (images only).
/// `gif_fps` / `gif_width` / `gif_colors`: GIF frame rate, longest edge and
/// palette size. Absent means the long-standing 15 fps at 480 px, 192 colours.
/// `target_bytes`: when set, the GIF is re-encoded with progressively smaller
/// settings until it fits. The fps is kept; size and colours give way.
#[tauri::command]
pub async fn convert_files(
    paths: Vec<String>,
    target: String,
    quality: Option<u8>,
    max_size: Option<u32>,
    gif_fps: Option<u32>,
    gif_width: Option<u32>,
    gif_colors: Option<u32>,
    target_bytes: Option<u64>,
) -> Vec<Converted> {
    let gif = GifOptions {
        fps: gif_fps.unwrap_or(15).clamp(1, 60),
        width: gif_width.unwrap_or(480).clamp(16, 4096),
        // 2 is the floor a GIF palette can express meaningfully; 256 its ceiling.
        colors: gif_colors.unwrap_or(192).clamp(2, 256),
    };
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|input| {
                let result = convert_one(
                    Path::new(&input),
                    &target,
                    quality.unwrap_or(85).clamp(1, 100),
                    max_size,
                    gif,
                    target_bytes.filter(|b| *b >= 4096),
                );
                match result {
                    Ok(out) => Converted { input, output: Some(out.to_string_lossy().into_owned()), error: None },
                    Err(e) => Converted { input, output: None, error: Some(e) },
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

fn convert_one(input: &Path, target: &str, quality: u8, max_size: Option<u32>, gif: GifOptions, budget: Option<u64>) -> Result<PathBuf, String> {
    let ext = extension(input);
    if ext == target || (ext == "jpeg" && target == "jpg") || (ext == "htm" && target == "html") || (ext == "markdown" && target == "md") {
        return Err("Ist schon in diesem Format".into());
    }
    let output = free_path(input, target);
    match kind_of(&ext) {
        "image" => convert_image(input, &output, target, quality, max_size)?,
        "audio" | "video" => convert_media(input, &output, target, quality, gif, budget)?,
        "document" => crate::documents::convert_document(input, &output, &ext, target)?,
        "table" => crate::documents::convert_table(input, &output, &ext, target)?,
        _ => return Err("Format wird nicht unterst├╝tzt".into()),
    }
    Ok(output)
}

fn load_image(input: &Path) -> Result<DynamicImage, String> {
    match extension(input).as_str() {
        "heic" | "heif" => decode_wic(input),
        _ => image::open(input).map_err(|_| "Bild konnte nicht gelesen werden".to_string()),
    }
}

/// HEIC/HEIF through Windows Imaging Component, which uses the installed
/// Microsoft HEIF/HEVC codecs. The `image` crate has no HEIC decoder.
fn decode_wic(path: &Path) -> Result<DynamicImage, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("HEIC decoder unavailable ({e})"))?;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let decoder = factory
            .CreateDecoderFromFilename(
                PCWSTR(wide.as_ptr()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnLoad,
            )
            .map_err(|e| format!("HEIC could not be opened (install the Microsoft HEIF Image Extension): {e}"))?;
        let frame = decoder.GetFrame(0).map_err(|e| format!("HEIC frame: {e}"))?;
        let source: IWICBitmapSource = frame.cast().map_err(|e| format!("HEIC frame: {e}"))?;
        let converter = factory.CreateFormatConverter().map_err(|e| format!("HEIC converter: {e}"))?;
        let no_palette: Option<&IWICPalette> = None;
        converter
            .Initialize(
                &source,
                &GUID_WICPixelFormat32bppRGBA,
                WICBitmapDitherTypeNone,
                no_palette,
                0.0,
                WICBitmapPaletteTypeCustom,
            )
            .map_err(|e| format!("HEIC pixel format: {e}"))?;
        let mut width = 0u32;
        let mut height = 0u32;
        converter.GetSize(&mut width, &mut height).map_err(|e| format!("HEIC size: {e}"))?;
        let stride = width * 4;
        let mut pixels = vec![0u8; (stride as usize) * (height as usize)];
        converter
            .CopyPixels(std::ptr::null(), stride, &mut pixels)
            .map_err(|e| format!("HEIC pixels: {e}"))?;
        let rgba = image::RgbaImage::from_raw(width, height, pixels).ok_or("HEIC produced an empty image")?;
        Ok(DynamicImage::ImageRgba8(rgba))
    }
}

fn convert_image(input: &Path, output: &Path, target: &str, quality: u8, max_size: Option<u32>) -> Result<(), String> {
    let mut img = load_image(input)?;
    let longest = |i: &DynamicImage| i.width().max(i.height());
    if let Some(max) = max_size.filter(|&m| m > 0 && longest(&img) > m) {
        img = img.resize(max, max, image::imageops::FilterType::Lanczos3);
    }
    // Icons are capped at 256 px.
    if target == "ico" && longest(&img) > 256 {
        img = img.resize(256, 256, image::imageops::FilterType::Lanczos3);
    }

    let file = File::create(output).map_err(|e| format!("Kann nicht speichern: {e}"))?;
    let mut writer = BufWriter::new(file);
    let result = match target {
        // JPEG has no transparency: flatten onto white instead of black.
        "jpg" => DynamicImage::ImageRgb8(flatten_white(&img)).write_with_encoder(JpegEncoder::new_with_quality(&mut writer, quality)),
        "webp" => img.write_with_encoder(WebPEncoder::new_lossless(&mut writer)),
        "png" => img.write_with_encoder(PngEncoder::new_with_quality(
            &mut writer,
            CompressionType::Best,
            FilterType::Adaptive,
        )),
        "bmp" => img.write_to(&mut writer, ImageFormat::Bmp),
        "gif" => img.write_to(&mut writer, ImageFormat::Gif),
        "ico" => img.write_to(&mut writer, ImageFormat::Ico),
        "tiff" => img.write_to(&mut writer, ImageFormat::Tiff),
        "dds" => write_dds(&img, &mut writer),
        _ => {
            drop(writer);
            let _ = std::fs::remove_file(output);
            return Err("Zielformat f├╝r Bilder nicht verf├╝gbar".into());
        }
    };
    result.map_err(|e| {
        let _ = std::fs::remove_file(output);
        format!("Umwandlung fehlgeschlagen: {e}")
    })
}

/// DDS as BC3 (DXT5, with alpha) including a mipmap chain, the format games and mods
/// expect most. `image` can only read DDS, so we write it ourselves.
fn write_dds(img: &DynamicImage, w: &mut impl std::io::Write) -> image::ImageResult<()> {
    let (width, height) = (img.width(), img.height());
    let levels = 32 - width.max(height).leading_zeros();
    let format = texpresso::Format::Bc3;
    let mut data = Vec::new();
    let mut level = img.to_rgba8();
    for i in 0..levels {
        if i > 0 {
            let (lw, lh) = ((width >> i).max(1), (height >> i).max(1));
            level = image::imageops::resize(&img.to_rgba8(), lw, lh, image::imageops::FilterType::Triangle);
        }
        let (lw, lh) = (level.width() as usize, level.height() as usize);
        let mut out = vec![0u8; format.compressed_size(lw, lh)];
        format.compress(level.as_raw(), lw, lh, texpresso::Params::default(), &mut out);
        data.extend_from_slice(&out);
    }

    let mut header = [0u32; 31];
    header[0] = 124; // dwSize
    header[1] = 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000; // CAPS|HEIGHT|WIDTH|PIXELFORMAT|MIPMAPCOUNT|LINEARSIZE
    header[2] = height;
    header[3] = width;
    header[4] = format.compressed_size(width as usize, height as usize) as u32;
    header[6] = levels;
    header[18] = 32; // DDS_PIXELFORMAT.dwSize
    header[19] = 0x4; // DDPF_FOURCC
    header[20] = u32::from_le_bytes(*b"DXT5");
    header[26] = 0x1000 | 0x8 | 0x40_0000; // TEXTURE|COMPLEX|MIPMAP
    w.write_all(b"DDS ")?;
    for v in header {
        w.write_all(&v.to_le_bytes())?;
    }
    w.write_all(&data)?;
    Ok(())
}

fn flatten_white(img: &DynamicImage) -> image::RgbImage {
    let rgba = img.to_rgba8();
    image::RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let p = rgba.get_pixel(x, y).0;
        let a = p[3] as f32 / 255.0;
        let blend = |c: u8| (c as f32 * a + 255.0 * (1.0 - a)).round() as u8;
        image::Rgb([blend(p[0]), blend(p[1]), blend(p[2])])
    })
}

/**
 * GIF encoding knobs. Palette size is the cheapest size lever: it costs colour
 * banding rather than sharpness, which is why a lower count keeps a bigger,
 * higher-frame-rate GIF inside a file-size budget.
 */
#[derive(Clone, Copy)]
struct GifOptions {
    fps: u32,
    width: u32,
    colors: u32,
}

impl Default for GifOptions {
    fn default() -> Self {
        Self { fps: 15, width: 480, colors: 192 }
    }
}

fn convert_media(
    input: &Path,
    output: &Path,
    target: &str,
    quality: u8,
    gif: GifOptions,
    budget: Option<u64>,
) -> Result<(), String> {
    let ffmpeg = ffmpeg().ok_or("F├╝r Audio/Video wird ffmpeg ben├╢tigt")?;
    let mut cmd = Command::new(&ffmpeg);
    cmd.arg("-hide_banner").arg("-loglevel").arg("error").arg("-n").arg("-i").arg(input);

    // Map quality 1ΓÇô100 roughly onto sensible encoder values.
    let crf = (35 - (quality as i32 * 17 / 100)).to_string(); // 100 ΓåÆ 18, 50 ΓåÆ 27
    let kbps = format!("{}k", 96 + quality as u32 * 224 / 100); // 100 ΓåÆ 320k
    match target {
        "mp3" => cmd.args(["-vn", "-c:a", "libmp3lame", "-b:a", &kbps]),
        "m4a" => cmd.args(["-vn", "-c:a", "aac", "-b:a", &kbps]),
        "wav" => cmd.args(["-vn", "-c:a", "pcm_s16le"]),
        "flac" => cmd.args(["-vn", "-c:a", "flac"]),
        "mp4" => cmd.args(["-c:v", "libx264", "-crf", &crf, "-preset", "medium", "-c:a", "aac", "-movflags", "+faststart"]),
        "webm" => cmd.args(["-c:v", "libvpx-vp9", "-crf", &crf, "-b:v", "0", "-c:a", "libopus"]),
        // Palette pipeline instead of one-shot gif encoding: a single global
        // palette is what keeps size down at high frame rates and resolutions.
        // stats_mode=diff weights only the pixels that change between frames,
        // dither=none stops the encoder spending bytes on noise, and the
        // palette is capped so busy footage cannot push it back up.
        // `-1` in scale keeps the aspect ratio; out-of-range values are clamped
        // by the caller.
        "gif" => {
            // With a byte budget the encoder is retried on smaller settings until
            // it fits; without one it runs exactly once at the chosen values.
            let limit = budget;
            let attempts = match limit {
                Some(max) => gif_attempts(gif, max),
                None => vec![gif],
            };
            for (i, attempt) in attempts.iter().enumerate() {
                let filter = gif_filter(*attempt);
                let mut run = Command::new(&ffmpeg);
                run.arg("-hide_banner").arg("-loglevel").arg("error").arg("-n").arg("-i").arg(input);
                run.args(["-vf", &filter, "-loop", "0"]).arg(output);
                hide_console(&mut run);
                let out = run.output().map_err(|e| format!("ffmpeg startet nicht: {e}"))?;
                if !out.status.success() {
                    let _ = std::fs::remove_file(output);
                    let msg = String::from_utf8_lossy(&out.stderr);
                    return Err(msg.lines().last().unwrap_or("ffmpeg-Fehler").chars().take(120).collect());
                }
                let size = std::fs::metadata(output).map(|m| m.len()).unwrap_or(0);
                let fits = match limit {
                    Some(max) => size <= max,
                    None => true,
                };
                if fits || i + 1 == attempts.len() {
                    return Ok(());
                }
            }
            return Ok(());
        }
        _ => return Err("Zielformat f├╝r Audio/Video nicht verf├╝gbar".into()),
    };
    cmd.arg(output);
    hide_console(&mut cmd);

    let out = cmd.output().map_err(|e| format!("ffmpeg startet nicht: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let _ = std::fs::remove_file(output);
        let msg = String::from_utf8_lossy(&out.stderr);
        Err(msg.lines().last().unwrap_or("ffmpeg-Fehler").chars().take(120).collect())
    }
}

/** One ffmpeg filter string for a palette-pipeline GIF at these settings. */
fn gif_filter(g: GifOptions) -> String {
    format!(
        "fps={fps},scale={w}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors={c}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
        fps = g.fps,
        w = g.width,
        c = g.colors
    )
}

/**
 * Descending list of settings to try when the file must fit `limit` bytes.
 * Frame rate is kept, because the user asked for it and dropping it changes how
 * the clip moves; width shrinks first (it costs detail), then the palette (it
 * costs colour). The last entry is the smallest combination worth producing.
 */
fn gif_attempts(g: GifOptions, _limit: u64) -> Vec<GifOptions> {
    let mut widths = vec![g.width, g.width * 3 / 4];
    widths.extend([720, 480, 360, 240, 160].iter().copied().filter(|w| *w < g.width));
    widths.dedup();

    let colors = [g.colors, 128, 64, 32, 16, 8].into_iter().filter(|c| *c <= g.colors);

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for w in widths {
        for c in colors.clone() {
            let candidate = GifOptions { fps: g.fps, width: w.clamp(16, 4096), colors: c };
            if seen.insert((candidate.width, candidate.colors)) {
                out.push(candidate);
            }
        }
    }
    out
}

fn ffmpeg() -> Option<PathBuf> {
    let mut probe = Command::new("ffmpeg");
    probe.arg("-version");
    hide_console(&mut probe);
    if probe.output().is_ok_and(|o| o.status.success()) {
        return Some(PathBuf::from("ffmpeg"));
    }
    // winget installs to %LOCALAPPDATA%\Microsoft\WinGet\Links
    let links = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Microsoft\\WinGet\\Links\\ffmpeg.exe");
    links.is_file().then_some(links)
}

#[cfg(windows)]
pub(crate) fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

fn extension(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn kind_of(ext: &str) -> &'static str {
    if IMAGE_IN.contains(&ext) {
        "image"
    } else if AUDIO_IN.contains(&ext) {
        "audio"
    } else if VIDEO_IN.contains(&ext) {
        "video"
    } else if crate::documents::DOC_IN.contains(&ext) {
        "document"
    } else if crate::documents::TABLE_IN.contains(&ext) {
        "table"
    } else {
        "other"
    }
}

/// "Photo.png" ΓåÆ "Photo.webp", or "Photo (1).webp" if taken.
fn free_path(input: &Path, ext: &str) -> PathBuf {
    let dir = input.parent().unwrap_or(Path::new("."));
    let stem = input.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Datei".into());
    let mut candidate = dir.join(format!("{stem}.{ext}"));
    let mut n = 1;
    while candidate.exists() {
        candidate = dir.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }
    candidate
}

