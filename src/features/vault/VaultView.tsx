import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  EyeSlash,
  Key,
  LockSimple,
  LockSimpleOpen,
  MagnifyingGlass,
  Plus,
  QrCode,
  Trash,
  WarningCircle,
  type IconWeight,
} from "@phosphor-icons/react";
import {
  VaultEditIcon,
  VaultEyeIcon,
  VaultEyeSlashIcon,
  VaultKeyIcon,
  VaultTrashIcon,
  VaultUserIcon,
} from "../../ui/glyphs";
import { content, springs, tick } from "../../design/motion";
import { createStore } from "../../lib/store";
import { HeaderActions, HeaderButton } from "../../notch/header";
import { Button, Empty, Segmented, Skeleton } from "../../ui/controls";
import { CopyCheck } from "../../ui/CardActions";
import {
  cancelVaultAutoLock,
  lockVaultImmediately,
  refreshVault,
  scheduleVaultAutoLock,
  vault,
  vaultError,
  vaultStatus,
  type VaultCode,
  type VaultItem,
  type VaultKind,
} from "../../platform/vault";
import { settings } from "../../settings/store";
import { PinEntry, unlockResult } from "./PinEntry";
import { HelloPrompt } from "./HelloPrompt";
import { PasswordForm, TokenForm, TotpForm } from "./forms";
import { errorText } from "./errors";
import { t } from "../../i18n";
import { togglePresentation, usePresenting } from "../privacy/store";

/** Hide a shown password again after this long. */
const REVEAL_MS = 15_000;
const FEEDBACK_MS = 1400;

/** Last segment survives closing the notch. */
let savedKind: VaultKind = "password";

type Screen =
  | { kind: "list" }
  | { kind: "password"; item: VaultItem | null; password: string }
  | { kind: "token"; item: VaultItem | null; token: string }
  | { kind: "totp" };

/**
 * Vault: passwords and 2FA codes, encrypted on this PC (src-tauri/src/vault.rs).
 * Leaving the tool or closing the notch locks it again.
 */
export function VaultView() {
  const hidden = usePresenting();
  useEffect(() => {
    if (hidden) {
      revealStore.set(null);
      lockVaultImmediately();
    }
  }, [hidden]);
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {hidden ? (
        <motion.div
          key="hidden"
          className="h-full"
          initial={{ opacity: 0, filter: "blur(4px)" }}
          animate={{ opacity: 1, filter: "blur(0px)", transition: content.enter }}
          exit={{ opacity: 0, filter: "blur(4px)", transition: content.exit }}
        >
          <Empty
            icon={EyeSlash}
            title={t("Hidden in presentation mode")}
            text={t("Vault stays locked until presentation ends.")}
            action={<Button onClick={togglePresentation}>{t("End presentation mode")}</Button>}
          />
        </motion.div>
      ) : (
        <motion.div
          key="vault"
          className="h-full"
          initial={{ opacity: 0, filter: "blur(4px)" }}
          animate={{ opacity: 1, filter: "blur(0px)", transition: content.enter }}
          exit={{ opacity: 0, filter: "blur(4px)", transition: content.exit }}
        >
          <VaultContent />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Unmounted in presentation mode, which also locks the vault. */
function VaultContent() {
  const status = vaultStatus.use();
  const [kind, setKindState] = useState<VaultKind>(savedKind);
  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  /** Action that hit "locked"; runs again after the PIN. */
  const [prompt, setPrompt] = useState<null | (() => Promise<void>)>(null);
  // Show the locked vault screen first; only start the Windows Hello / passkey
  // prompt after the user clicks Unlock.
  const [helloDismissed, setHelloDismissed] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const setKind = (k: VaultKind) => {
    savedKind = k;
    setKindState(k);
  };

  useEffect(() => {
    // Reopening the Vault tab within the auto-lock window cancels the timer.
    cancelVaultAutoLock();
    void refreshVault();
    const onUnload = () => lockVaultImmediately();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      revealStore.set(null);
      scheduleVaultAutoLock(settings.get().vaultLockAfter);
    };
  }, []);

  // Keep the Rust session alive while the Vault tab is open (hover-open or pinned).
  useEffect(() => {
    if (!status?.unlocked) return;
    const id = window.setInterval(() => void vault.heartbeat(), 60_000);
    return () => window.clearInterval(id);
  }, [status?.unlocked]);

  /** Runs an action; if Rust says "locked", asks for the PIN and tries again. */
  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (e) {
      if (vaultError(e) === "locked") setPrompt(() => action);
      else setNotice(errorText(vaultError(e)));
    }
  };

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(id);
  }, [notice]);

  let body: ReactNode;
  let key: string;
  if (!status) {
    key = "loading";
    body = (
      <div className="flex flex-col gap-2 pt-1">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  } else if (status.unreadable) {
    key = "unreadable";
    body = <Unreadable />;
  } else if (!status.hasPin) {
    key = "setup";
    body = <Setup />;
  } else if (prompt && status.hello) {
    key = "hello";
    body = (
      <HelloPrompt
        onCancel={() => {
          setPrompt(null);
          setHelloDismissed(true);
        }}
        onUnlocked={async () => {
          const retry = prompt;
          setPrompt(null);
          await run(retry);
        }}
      />
    );
  } else if (prompt) {
    key = "pin";
    body = (
      <PinEntry
        title={t("Enter PIN")}
        lockedFor={status.lockedFor}
        onCancel={() => setPrompt(null)}
        onSubmit={async (pin) => {
          try {
            await vault.unlock(pin);
          } catch (e) {
            return unlockResult(vaultError(e));
          }
          const retry = prompt;
          setPrompt(null);
          await run(retry);
          return null;
        }}
      />
    );
  } else if (status.hello && !status.unlocked && helloDismissed) {
    key = "hello-locked";
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-2.5 text-center">
        <div className="flex size-10 items-center justify-center rounded-full bg-fill-2 text-label-2">
          <LockSimple size={20} weight="bold" />
        </div>
        <div>
          <div className="text-body font-medium text-label">{t("Vault locked")}</div>
          <div className="mt-0.5 text-caption text-label-3">{t("Unlock with Windows Hello.")}</div>
        </div>
        <div className="flex items-center gap-2">
          <Button primary onClick={() => setHelloDismissed(false)}>
            {t("Unlock with Windows Hello")}
          </Button>
          <Button
            onClick={() =>
              void run(async () => {
                await vault.helloUnlock();
                await vault.helloDisable();
                setHelloDismissed(true);
              })
            }
          >
            {t("Switch to Notch PIN")}
          </Button>
        </div>
      </div>
    );
  } else if (status.hello && !status.unlocked) {
    key = "hello-auto";
    body = (
      <HelloPrompt
        onCancel={() => setHelloDismissed(true)}
        onUnlocked={async () => {
          setHelloDismissed(false);
          await refreshVault();
        }}
      />
    );
  } else if (!status.hello && !status.unlocked && (status.pinPasswords || status.pinTotp)) {
    key = "pin-locked";
    body = (
      <PinEntry
        title={t("Unlock vault")}
        lockedFor={status.lockedFor}
        onSubmit={async (pin) => {
          try {
            await vault.unlock(pin);
          } catch (e) {
            return unlockResult(vaultError(e));
          }
          await refreshVault();
          return null;
        }}
      />
    );
  } else if (screen.kind === "password") {
    key = `password-${screen.item?.id ?? "new"}`;
    body = (
      <PasswordForm
        item={screen.item}
        password={screen.password}
        onDone={() => setScreen({ kind: "list" })}
        run={run}
      />
    );
  } else if (screen.kind === "token") {
    key = `token-${screen.item?.id ?? "new"}`;
    body = (
      <TokenForm
        item={screen.item}
        token={screen.token}
        onDone={() => setScreen({ kind: "list" })}
        run={run}
      />
    );
  } else if (screen.kind === "totp") {
    key = "totp";
    body = <TotpForm onDone={() => setScreen({ kind: "list" })} run={run} />;
  } else {
    key = "list";
    body = (
      <List
        kind={kind}
        setKind={setKind}
        items={status.items}
        unlocked={status.unlocked}
        codesNeedPin={status.pinTotp}
        run={run}
        onAdd={() =>
          setScreen(
            kind === "password"
              ? { kind: "password", item: null, password: "" }
              : kind === "token"
                ? { kind: "token", item: null, token: "" }
                : { kind: "totp" },
          )
        }
        onEdit={(item) =>
          void run(async () => {
            const secret = await vault.reveal(item.id);
            setScreen(item.kind === "token" ? { kind: "token", item, token: secret } : { kind: "password", item, password: secret });
          })
        }
      />
    );
  }

  const ready = status?.hasPin && !status.unreadable;
  return (
    <div className="relative flex h-full flex-col px-4 pt-1 pb-3">
      {ready && key === "list" && (
        <HeaderActions>
          <HeaderButton
            label={status.unlocked ? t("Lock") : t("Unlock")}
            active={status.unlocked}
            onClick={() =>
              status.unlocked
                ? (revealStore.set(null), setHelloDismissed(true), lockVaultImmediately())
                : (setHelloDismissed(false), setPrompt(() => async () => {}))
            }
          >
            {status.unlocked ? <LockSimpleOpen size={14} weight="bold" /> : <LockSimple size={14} weight="bold" />}
          </HeaderButton>
          <HeaderButton
            label={kind === "password" ? t("Add password") : kind === "token" ? t("Add API / token") : t("Add 2FA")}
            onClick={() =>
              setScreen(
                kind === "password"
                  ? { kind: "password", item: null, password: "" }
                  : kind === "token"
                    ? { kind: "token", item: null, token: "" }
                    : { kind: "totp" },
              )
            }
          >
            <Plus size={14} weight="bold" />
          </HeaderButton>
        </HeaderActions>
      )}

      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={key}
          className="flex min-h-0 flex-1 flex-col"
          initial={{ opacity: 0, filter: "blur(4px)" }}
          animate={{ opacity: 1, filter: "blur(0px)", transition: content.enter }}
          exit={{ opacity: 0, filter: "blur(4px)", transition: content.exit }}
        >
          {body}
        </motion.div>
      </AnimatePresence>
      <AnimatePresence>
        {notice && (
          <motion.div
            className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center"
            initial={{ opacity: 0, transform: "translateY(4px)" }}
            animate={{ opacity: 1, transform: "translateY(0px)", transition: content.enter }}
            exit={{ opacity: 0, transition: content.exit }}
          >
            <span className="notch-panel flex items-center gap-1.5 rounded-full px-3 py-1 text-caption text-label-2 shadow-[0_6px_18px_rgb(0_0_0/0.45)]">
              <WarningCircle size={12} weight="bold" className="text-orange" />
              {notice}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------- Setup ----------

function Setup() {
  const [first, setFirst] = useState<string | null>(null);
  return first === null ? (
    <PinEntry
      key="new"
      setup
      title={t("Set up the vault")}
      onSubmit={async (pin) => {
        setFirst(pin);
        return null;
      }}
    />
  ) : (
    <PinEntry
      key="confirm"
      setup
      title={t("Confirm PIN")}
      onCancel={() => setFirst(null)}
      onSubmit={async (pin) => {
        if (pin !== first) return t("PINs don't match");
        try {
          await vault.setup(pin);
        } catch (e) {
          return errorText(vaultError(e));
        }
        return null;
      }}
    />
  );
}

function Unreadable() {
  const [confirm, setConfirm] = useState(false);
  return (
    <Empty
      icon={WarningCircle}
      title={t("Vault can't be read")}
      text={t("Another Windows account or damaged.")}
      action={
        <Button onClick={() => (confirm ? void vault.reset() : setConfirm(true))}>{confirm ? t("Really delete everything?") : t("Reset vault")}</Button>
      }
    />
  );
}

// ---------- List ----------

function List(props: {
  kind: VaultKind;
  setKind: (k: VaultKind) => void;
  items: VaultItem[];
  unlocked: boolean;
  codesNeedPin: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onAdd: () => void;
  onEdit: (item: VaultItem) => void;
}) {
  const [query, setQuery] = useState("");
  const counts = { password: 0, totp: 0, token: 0 };
  for (const i of props.items) counts[i.kind]++;
  const q = query.trim().toLowerCase();
  const items = props.items
    .filter((i) => i.kind === props.kind && (!q || i.name.toLowerCase().includes(q) || i.username.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const showCodes = !props.codesNeedPin || props.unlocked;

  return (
    <>
      <div className="flex shrink-0 items-center gap-2">
        <Segmented
          id="vault-kind"
          value={props.kind}
          onChange={props.setKind}
          options={[
            { value: "password", label: <Count label={t("Passwords")} n={counts.password} /> },
            { value: "totp", label: <Count label={t("2FA")} n={counts.totp} /> },
            { value: "token", label: <Count label={t("API")} n={counts.token} /> },
          ]}
        />
        <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[8px] bg-fill-1 px-2 text-label-3 focus-within:bg-fill-2">
          <MagnifyingGlass size={12} weight="bold" className="shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search")}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-footnote text-label outline-none placeholder:text-label-4"
          />
        </label>
      </div>

      <div
        className="-mx-1 mt-1.5 min-h-0 flex-1 overflow-y-auto px-1 pb-3 [scrollbar-width:none]"
        style={{ maskImage: "linear-gradient(180deg, #000 calc(100% - 20px), transparent)" }}
      >
        {counts[props.kind] === 0 ? (
          props.kind === "password" ? (
            <Empty
              icon={Key}
              title={t("No passwords yet")}
              text={t("Logins stay encrypted on this PC.")}
              action={<Button icon={Plus} onClick={props.onAdd}>{t("Add password")}</Button>}
            />
          ) : props.kind === "token" ? (
            <Empty
              icon={Key}
              title={t("No API keys or tokens yet")}
              text={t("Store API keys (with optional Base URL) or standalone tokens encrypted on this PC.")}
              action={<Button icon={Plus} onClick={props.onAdd}>{t("Add API / token")}</Button>}
            />
          ) : (
            <Empty
              icon={QrCode}
              title={t("No 2FA codes yet")}
              text={t("Paste a QR code with Ctrl+V or type the key.")}
              action={<Button icon={Plus} onClick={props.onAdd}>{t("Add 2FA")}</Button>}
            />
          )
        ) : items.length === 0 ? (
          <div className="flex h-full items-center justify-center text-body text-label-3">{t("Nothing found")}</div>
        ) : props.kind === "password" ? (
          <div className="flex flex-col gap-1.5">
            <AnimatePresence initial={false}>
              {items.map((item, i) => (
                <PasswordRow key={item.id} item={item} index={i} run={props.run} onEdit={() => props.onEdit(item)} />
              ))}
            </AnimatePresence>
          </div>
        ) : props.kind === "token" ? (
          <div className="flex flex-col gap-1.5">
            <AnimatePresence initial={false}>
              {items.map((item, i) => (
                <TokenRow key={item.id} item={item} index={i} run={props.run} onEdit={() => props.onEdit(item)} />
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <Codes items={items} show={showCodes} run={props.run} />
        )}
      </div>
    </>
  );
}

function Count({ label, n }: { label: string; n: number }) {
  return (
    <span className="flex items-center gap-1.5">
      {label}
      {n > 0 && <span className="tabular text-label-3">{n}</span>}
    </span>
  );
}

function Row(props: { index: number; children: ReactNode; onClick?: () => void; label?: string }) {
  return (
    <motion.div
      role={props.onClick ? "button" : undefined}
      aria-label={props.label}
      onClick={props.onClick}
      initial={{ opacity: 0, transform: "translateY(4px)" }}
      animate={{ opacity: 1, transform: "translateY(0px)", transition: { ...content.enter, delay: 0.05 + props.index * 0.035 } }}
      className={`group flex h-11 items-center gap-2.5 rounded-[10px] px-2 hover:bg-fill-1 ${props.onClick ? "pressable cursor-pointer" : ""}`}
    >
      {props.children}
    </motion.div>
  );
}

/** Password / token card row: always-visible actions, no hover chrome. */
function CredentialRow(props: { index: number; children: ReactNode }) {
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scaleY: 0.9, minHeight: 0, height: 0, marginTop: 0, paddingTop: 0, paddingBottom: 0 }}
      transition={{ ...springs.snappy, opacity: { duration: 0.22, ease: [0.23, 1, 0.32, 1] } }}
      // Entry keeps the calm staggered reveal the rest of the list uses.
      style={{ transformOrigin: "50% 0%", animationDelay: `${0.05 + props.index * 0.035}s` }}
      className="flex min-h-[46px] items-center gap-2.5 overflow-hidden rounded-[12px] bg-fill-1 px-2.5 py-2"
    >
      {props.children}
    </motion.div>
  );
}

function Monogram({ name }: { name: string }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-fill-2 text-footnote font-semibold text-label-2">
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

type RowGlyph = React.ComponentType<{ size?: number; weight?: IconWeight; className?: string }>;

function RowIcon(props: { label: string; icon: RowGlyph; onClick: () => void; active?: boolean; danger?: boolean }) {
  const I = props.icon;
  return (
    <button
      aria-label={props.label}
      title={props.label}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
      className={`pressable pressable-fill flex size-7 items-center justify-center rounded-full ${
        props.danger ? "bg-red/15 text-red" : props.active ? "text-label" : "text-label-3 hover:text-label-2"
      }`}
    >
      <I size={14} weight="bold" />
    </button>
  );
}

/**
 * Short "copied" line in place of the subtitle. A store, not row state: after a PIN
 * prompt the list is rebuilt and the retried action must still reach the new row.
 */
const feedbackStore = createStore<{ id: string; text: string; field?: "username" | "password" } | null>(null);
let feedbackTimer: number | undefined;

function useFeedback(id: string) {
  const current = feedbackStore.use();
  const show = (text: string, field?: "username" | "password", ms = FEEDBACK_MS) => {
    feedbackStore.set({ id, text, field });
    window.clearTimeout(feedbackTimer);
    feedbackTimer = window.setTimeout(() => feedbackStore.set(null), ms);
  };
  return [current?.id === id ? current.text : null, show, current?.id === id ? (current.field ?? null) : null] as const;
}

function Copied({ text }: { text: string }) {
  return (
    <span className="flex items-center gap-1 text-green">
      <CopyCheck size={11} />
      {text}
    </span>
  );
}

/**
 * Copy actions compact into one pill. After a copy it morphs into a plain
 * monochrome label, then crossfades back to the two icon buttons.
 */
function CopyPill({ copied, label, children }: { copied: boolean; label: string; children: ReactNode }) {
  return (
    <motion.div
      layout
      transition={{ duration: 0.12, ease: "easeOut" }}
      className={`inline-flex h-7 items-center overflow-hidden whitespace-nowrap ${
        copied
          ? "justify-center rounded-full bg-white/[0.13] px-2.5 text-[11px] font-medium tracking-[-0.01em] text-white"
          : "gap-0.5 rounded-full bg-white/[0.075] px-[3px]"
      }`}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {copied ? (
          <motion.span
            key="copied"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          >
            {label}
          </motion.span>
        ) : (
          <motion.span
            key="icons"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="inline-flex items-center gap-0.5"
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** One shown password at a time; a store for the same reason as the feedback. */
const revealStore = createStore<{ id: string; password: string } | null>(null);
let revealTimer: number | undefined;

/**
 * Row-level delete: one tap, done. No arm/confirm state and no colour change —
 * the click removes the entry immediately and the row's exit animates out.
 */
function useRowDelete(item: VaultItem, run: (a: () => Promise<void>) => Promise<void>) {
  return { remove: () => void run(() => vault.remove(item.id)) };
}

function PasswordRow(props: {
  item: VaultItem;
  index: number;
  run: (a: () => Promise<void>) => Promise<void>;
  onEdit: () => void;
}) {
  const { item, run } = props;
  const revealed = revealStore.use();
  const shown = revealed?.id === item.id ? revealed.password : null;
  const setShown = (password: string | null) => {
    window.clearTimeout(revealTimer);
    revealStore.set(password === null ? null : { id: item.id, password });
    if (password !== null) revealTimer = window.setTimeout(() => revealStore.set(null), REVEAL_MS);
  };
  const [feedback, showFeedback, copiedField] = useFeedback(item.id);
  const del = useRowDelete(item, run);

  const copy = (field: "username" | "password") =>
    void run(async () => {
      await vault.copy(item.id, field);
      showFeedback(field === "username" ? t("User copied") : t("Pass copied"), field, 1200);
    });

  return (
    <CredentialRow index={props.index}>
      <Monogram name={item.name} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-body text-label">{item.name}</div>
        <div className="truncate text-caption text-label-3">
          {shown !== null ? (
            <span className="tabular tracking-wide text-label select-text">{shown}</span>
          ) : (
            item.username || t("No username")
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <CopyPill copied={copiedField !== null} label={feedback ?? ""}>
          {item.username && (
            <button
              type="button"
              aria-label={t("Copy username")}
              title={t("Copy username")}
              onClick={() => copy("username")}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-[#f5f5f7]/80 transition-transform duration-100 active:scale-[0.86]"
            >
              <VaultUserIcon size={13} />
            </button>
          )}
          <button
            type="button"
            aria-label={t("Copy password")}
            title={t("Copy password")}
            onClick={() => copy("password")}
            className="flex size-6 cursor-pointer items-center justify-center rounded-full text-[#f5f5f7]/80 transition-transform duration-100 active:scale-[0.86]"
          >
            <VaultKeyIcon size={13} />
          </button>
        </CopyPill>
        <span aria-hidden className="h-[13px] w-px shrink-0 bg-white/[0.11]" />
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            aria-label={shown !== null ? t("Hide") : t("Show")}
            title={shown !== null ? t("Hide") : t("Show")}
            onClick={() => (shown !== null ? setShown(null) : void run(async () => setShown(await vault.reveal(item.id))))}
            className={`flex size-6 cursor-pointer items-center justify-center rounded-[7px] transition-[transform,color] duration-100 active:scale-[0.86] ${
              shown !== null ? "text-label" : "text-label-3"
            }`}
          >
            {shown !== null ? <VaultEyeSlashIcon size={13} /> : <VaultEyeIcon size={13} />}
          </button>
          <button
            type="button"
            aria-label={t("Edit")}
            title={t("Edit")}
            onClick={props.onEdit}
            className="flex size-6 cursor-pointer items-center justify-center rounded-[7px] text-label-3 transition-[transform,color] duration-100 active:scale-[0.86]"
          >
            <VaultEditIcon size={13} />
          </button>
          <button
            type="button"
            aria-label={t("Delete")}
            title={t("Delete")}
            onClick={del.remove}
            className="pressable flex size-6 cursor-pointer items-center justify-center rounded-full text-label-3 hover:text-red active:text-red"
          >
            <VaultTrashIcon size={14} />
          </button>
        </div>
      </div>
    </CredentialRow>
  );
}

function TokenRow(props: { item: VaultItem; index: number; run: (a: () => Promise<void>) => Promise<void>; onEdit: () => void }) {
  const { item, run } = props;
  const revealed = revealStore.use();
  const shown = revealed?.id === item.id ? revealed.password : null;
  const setShown = (val: string | null) => {
    window.clearTimeout(revealTimer);
    revealStore.set(val === null ? null : { id: item.id, password: val });
    if (val !== null) revealTimer = window.setTimeout(() => revealStore.set(null), REVEAL_MS);
  };
  const [feedback, showFeedback, copiedField] = useFeedback(item.id);
  const del = useRowDelete(item, run);
  const hasUrl = !!item.username;

  const copy = (field: "username" | "password") =>
    void run(async () => {
      await vault.copy(item.id, field);
      showFeedback(field === "username" ? t("URL copied") : t("Key copied"), field, 1200);
    });

  return (
    <CredentialRow index={props.index}>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-fill-2 text-[9px] font-bold tracking-tight text-label-2 uppercase">
        {hasUrl ? "API" : "TOK"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-body text-label">{item.name}</div>
        <div className="truncate text-caption text-label-3">
          {shown !== null ? (
            <span className="tabular tracking-wide text-label select-text">{shown}</span>
          ) : (
            item.username || t("Token only")
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <CopyPill copied={copiedField !== null} label={feedback ?? ""}>
          {hasUrl && (
            <button
              type="button"
              aria-label={t("Copy Base URL")}
              title={t("Copy Base URL")}
              onClick={() => copy("username")}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-[#f5f5f7]/80 transition-transform duration-100 active:scale-[0.86]"
            >
              <VaultUserIcon size={13} />
            </button>
          )}
          <button
            type="button"
            aria-label={t("Copy key / token")}
            title={t("Copy key / token")}
            onClick={() => copy("password")}
            className="flex size-6 cursor-pointer items-center justify-center rounded-full text-[#f5f5f7]/80 transition-transform duration-100 active:scale-[0.86]"
          >
            <VaultKeyIcon size={13} />
          </button>
        </CopyPill>
        <span aria-hidden className="h-[13px] w-px shrink-0 bg-white/[0.11]" />
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            aria-label={shown !== null ? t("Hide") : t("Show")}
            title={shown !== null ? t("Hide") : t("Show")}
            onClick={() => (shown !== null ? setShown(null) : void run(async () => setShown(await vault.reveal(item.id))))}
            className={`flex size-6 cursor-pointer items-center justify-center rounded-[7px] transition-[transform,color] duration-100 active:scale-[0.86] ${
              shown !== null ? "text-label" : "text-label-3"
            }`}
          >
            {shown !== null ? <VaultEyeSlashIcon size={13} /> : <VaultEyeIcon size={13} />}
          </button>
          <button
            type="button"
            aria-label={t("Edit")}
            title={t("Edit")}
            onClick={props.onEdit}
            className="flex size-6 cursor-pointer items-center justify-center rounded-[7px] text-label-3 transition-[transform,color] duration-100 active:scale-[0.86]"
          >
            <VaultEditIcon size={13} />
          </button>
          <button
            type="button"
            aria-label={t("Delete")}
            title={t("Delete")}
            onClick={del.remove}
            className="pressable flex size-6 cursor-pointer items-center justify-center rounded-full text-label-3 hover:text-red active:text-red"
          >
            <VaultTrashIcon size={14} />
          </button>
        </div>
      </div>
    </CredentialRow>
  );
}

// ---------- 2FA codes ----------

/** Codes plus when they were fetched; refetched when the shortest window rolls over. */
function Codes(props: { items: VaultItem[]; show: boolean; run: (a: () => Promise<void>) => Promise<void> }) {
  const [codes, setCodes] = useState<{ list: VaultCode[]; at: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const ids = props.items.map((i) => i.id).join();

  useEffect(() => {
    if (!props.show) return setCodes(null);
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const list = await vault.codes();
        if (cancelled) return;
        const at = Date.now();
        setCodes({ list, at });
        const next = Math.min(...list.map((c) => c.remaining), 30);
        timer = window.setTimeout(load, next * 1000 + 60);
      } catch {
        if (!cancelled) setCodes(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [props.show, ids]);

  useEffect(() => {
    if (!props.show) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [props.show]);

  const byId = useMemo(() => new Map(codes?.list.map((c) => [c.id, c]) ?? []), [codes]);
  return props.items.map((item, i) => {
    const c = byId.get(item.id);
    const left = c && codes ? Math.max(0, Math.ceil(c.remaining - (now - codes.at) / 1000)) : null;
    return <TotpRow key={item.id} item={item} index={i} code={c && left ? c.code : null} left={left} period={c?.period ?? item.period} run={props.run} />;
  });
}

function TotpRow(props: { item: VaultItem; index: number; code: string | null; left: number | null; period: number; run: (a: () => Promise<void>) => Promise<void> }) {
  const { item, run } = props;
  const [feedback, showFeedback] = useFeedback(item.id);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (!confirm) return;
    const id = window.setTimeout(() => setConfirm(false), 3000);
    return () => window.clearTimeout(id);
  }, [confirm]);

  const copy = () =>
    void run(async () => {
      await vault.copy(item.id, "code");
      showFeedback(t("Code copied"));
    });

  return (
    <Row index={props.index} onClick={copy} label={t("{name}: copy code", { name: item.name })}>
      <Monogram name={item.name} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-body text-label">{item.name}</div>
        <div className="truncate text-caption text-label-3">{feedback ? <Copied text={feedback} /> : item.username || " "}</div>
      </div>
      <div className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
        <RowIcon
          label={confirm ? t("Really delete?") : t("Delete")}
          icon={Trash}
          danger={confirm}
          onClick={() => (confirm ? void run(() => vault.remove(item.id)) : setConfirm(true))}
        />
      </div>
      <span className={`tabular text-title font-medium tracking-[0.06em] ${props.code ? "text-label" : "text-label-4"}`}>
        {props.code ? `${props.code.slice(0, Math.ceil(props.code.length / 2))} ${props.code.slice(Math.ceil(props.code.length / 2))}` : "••• •••"}
      </span>
      <Ring left={props.left} period={props.period} />
    </Row>
  );
}

const R = 7;
const CIRC = 2 * Math.PI * R;

/** Time left for the code; runs down once per second, red in the last 5 s. */
function Ring({ left, period }: { left: number | null; period: number }) {
  const fraction = left === null ? 1 : left / period;
  const urgent = left !== null && left <= 5;
  return (
    <span className="relative flex size-[18px] shrink-0 items-center justify-center">
      <svg viewBox="0 0 18 18" className="absolute inset-0 -rotate-90">
        <circle cx="9" cy="9" r={R} fill="none" strokeWidth="2" className="stroke-fill-2" />
        {left !== null && (
          <motion.circle
            cx="9"
            cy="9"
            r={R}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={CIRC}
            initial={false}
            animate={{ strokeDashoffset: CIRC * (1 - fraction) }}
            transition={left >= period - 1 ? { duration: 0 } : tick}
            className={`transition-[stroke] duration-200 ${urgent ? "stroke-red" : "stroke-label-2"}`}
          />
        )}
      </svg>
      {left === null && <LockSimple size={9} weight="bold" className="text-label-4" />}
    </span>
  );
}

