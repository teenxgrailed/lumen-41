"use client";

import { useRef, useState } from "react";

import { LuLock, LuSearch, LuX } from "react-icons/lu";

import { usePlan } from "@/lib/needt3/hooks/plan";
import { offersTrial } from "@/lib/needt3/paywall";
import { priceStrings } from "@/lib/needt3/pricing";
import { useStoreDistribution } from "@/lib/use-store-distribution";

import { AiSetup } from "../../connections/AiSetup";
import { visibleTools } from "../../connections/AiToolsPanel";
import { ApiAccess } from "../../connections/ApiAccess";
import { CalDavForm } from "../../connections/CalDavForm";
import { appBrand, appUsed, scopeChips } from "../../connections/ConnectedApps";
import {
  ConnectionsSetup,
  useInertOutside,
} from "../../connections/ConnectionsSetup";
import { GoogleTasksLists } from "../../connections/GoogleTasksLists";
import { refocus } from "../../connections/MoreMenu";
import {
  CATEGORY_LABEL,
  type CnItem,
  canChooseLists,
  canSyncNow,
  disconnectTitle,
  syncLine,
} from "../../connections/derive";
import {
  AI_META,
  type AiToolId,
  appsFor,
  toolAvailable,
} from "../../connections/mcp";
import { mergeQueries } from "../../connections/query";
import { strings } from "../../connections/strings";
import { telegramShown } from "../../connections/telegram";
import type { ConnectionsController } from "../../connections/useConnectionsController";
import type { ConnectedApp } from "../../connections/useMcpConnect";
import { useTelegramChannel } from "../../connections/useTelegramChannel";
import { PxSky } from "../../scenes";
import {
  PkButton,
  PkChips,
  PkEmpty,
  PkGlass,
  PkHold,
  PkHueTile,
  PkScreen,
  PkSection,
  PkSheet,
  pkCx,
} from "../kit";
import { usePhoneOverlays } from "../overlays/store";
import { PhoneState, PplRow, PplTile } from "./Parts";
import { TelegramPhoneRow } from "./TelegramPhoneRow";
import {
  chipPressed,
  connectionChips,
  connectionMeta,
  connectionsSub,
  disconnectText,
  groupConnections,
  pickChip,
  statusWord,
} from "./logic";

const P = priceStrings();

/** Keeps the last non-null value so a closing sheet still draws what it showed. */
function useLast<T>(value: T | null) {
  const last = useRef<T | null>(null);
  if (value) last.current = value;
  return value ?? last.current;
}

/**
 * Connections on the phone (phone-places.jsx `PplConnections`), over the same
 * controller as the desktop cards: what is connected, Connect / Reconnect
 * (which leave for the provider's own consent screen exactly as the desktop
 * does), and Disconnect after a confirm. A tap or hold on a row opens the
 * account sheet.
 *
 * A connected calendar or mailbox also has "Sync now" in its sheet.
 *
 * Apps that signed in through Needt's OAuth are listed under "Connected
 * apps" with their permissions and dates; Disconnect asks first.
 *
 * //todo: the calendar sync settings, the consent sheet's scope list.
 */
/**
 * The setup on the phone: a modal layer over the app (dialog, everything
 * behind it inert), on the same PxSky the screens use. Under reduced motion
 * the sky paints one still frame (sky-engine).
 */
function SetupLayer({ c }: { c: ConnectionsController }) {
  const layer = useRef<HTMLDivElement>(null);
  useInertOutside(layer);
  return (
    <div
      ref={layer}
      className="cs-phone"
      data-px-scope=""
      role="dialog"
      aria-modal="true"
      aria-label="Set up connections"
    >
      <PxSky variant="a" horizon="cloudsea" fps={15} />
      <div className="cs-phone-scroll">
        <ConnectionsSetup s={c.onboarding} c={c} />
      </div>
    </div>
  );
}

export function ConnectionsPhone({ c }: { c: ConnectionsController }) {
  const openPaywall = usePhoneOverlays((s) => s.openPaywall);
  const plan = usePlan();
  const store = useStoreDistribution();
  const [acctKey, setAcctKey] = useState<string | null>(null);
  const [appBye, setAppBye] = useState<ConnectedApp | null>(null);
  const [appGoing, setAppGoing] = useState(false);
  const B = useLast(appBye);
  const acctNow = acctKey
    ? (c.items.find((i) => i.key === acctKey) ?? null)
    : null;
  const A = useLast<CnItem>(acctNow);
  const C = useLast<CnItem>(c.confirm);

  // Telegram links with a code, not OAuth: its own row, absent when the
  // server does not list it.
  const telegram = useTelegramChannel();
  const tg = telegram.data ?? null;
  const tgShown = telegramShown(tg, { q: c.q, chip: c.chip, show: c.show });

  const query = mergeQueries([c.catalog, c.accounts]);
  const loaded = query.data !== undefined;
  const { down, groups } = groupConnections(c.shown);

  const row = (item: CnItem) => {
    const busy = c.busy === item.key;
    const m = connectionMeta(item, busy);
    const lost = item.state === "disconnected";
    const on = item.state === "connected";
    const action = lost ? (
      <PkButton
        kind="primary"
        small
        className="ppl-act"
        disabled={busy}
        onClick={() => void c.connect(item)}
        data-ppl-reconnect={item.slug}
      >
        {busy ? "Connecting" : "Reconnect"}
      </PkButton>
    ) : on ? null : (
      <PkButton
        kind="chip"
        disabled={busy}
        onClick={() => void c.connect(item)}
        data-ppl-connect={item.slug}
      >
        {busy ? "Connecting" : "Connect"}
      </PkButton>
    );
    return (
      <PkHold key={item.key} onHold={() => setAcctKey(item.key)}>
        <PplRow
          lead={<PplTile slug={item.slug} />}
          tone={m.tone}
          title={item.name}
          meta={m.text}
          action={action}
          onOpen={() => setAcctKey(item.key)}
          openLabel={`${item.name}, details`}
          data={{
            "data-ppl-conn": item.slug,
            "data-state": busy ? "connecting" : item.state,
          }}
        />
      </PkHold>
    );
  };

  const aiRow = (id: AiToolId) => {
    const ready = toolAvailable(id, c.mcp.oauthUrl);
    const on = appsFor(id, c.mcp.apps ?? []).length > 0;
    return (
      <PplRow
        key={id}
        lead={<PplTile slug={id} />}
        title={AI_META[id].label}
        meta={
          on
            ? "Connected"
            : ready
              ? AI_META[id].kind
              : "Sign-in link opens soon"
        }
        tone={on ? "on" : null}
        action={
          <PkButton
            kind="chip"
            disabled={!ready}
            // Free has no AI tools (the tab is its promo): a found tool opens it.
            onClick={() => (c.locked ? c.pickTab("ai") : c.setSetup(id))}
            data-ppl-ai-connect={id}
          >
            {c.locked ? "Open" : on ? "Steps" : "Connect"}
          </PkButton>
        }
        data={{ "data-ppl-ai": id }}
      />
    );
  };

  const tabs = (
    <div className="ppl-tabs" role="tablist" aria-label="Connection type">
      {(
        [
          ["apps", "Apps & services"],
          ["ai", "AI tools"],
        ] as const
      ).map(([k, label]) => (
        <PkGlass
          key={k}
          as="button"
          round
          role="tab"
          aria-selected={c.tab === k}
          className={pkCx("ppl-tab", c.tab === k && "is-on")}
          onClick={() => c.pickTab(k)}
          data-ppl-tab={k}
        >
          {label}
          {k === "ai" && c.locked ? <LuLock size={13} aria-hidden /> : null}
          {k === "apps" && c.counts.issues ? (
            <span className="pk-alert-dot" />
          ) : null}
        </PkGlass>
      ))}
    </div>
  );

  const chips = connectionChips(c.items);
  const searching = c.q.trim().length > 0;
  // A search looks across Apps & services and AI tools; the chip and the
  // Connected / All split only narrow a browse (derive.filterItems).
  const aiHits = searching
    ? visibleTools({ q: c.q, show: "all", mcp: c.mcp })
    : [];
  const appsTab = (
    <PhoneState query={query} screen="connections">
      <label className="ppl-search pk-glass is-round">
        <LuSearch size={16} aria-hidden />
        <input
          type="search"
          value={c.q}
          onChange={(e) => c.setQ(e.target.value)}
          placeholder="Search apps and AI tools"
          aria-label="Search apps, services and AI tools"
          enterKeyHint="search"
          autoComplete="off"
          data-ppl-search=""
        />
        {c.q ? (
          <button
            type="button"
            className="ppl-search-x"
            aria-label="Clear search"
            onClick={() => c.setQ("")}
          >
            <LuX size={14} aria-hidden />
          </button>
        ) : null}
      </label>
      <PkChips className="ppl-chips" label="Categories">
        {chips.map((chip) => {
          const on = chipPressed(chip.id, c, searching);
          return (
            <PkGlass
              key={chip.id}
              as="button"
              round
              className={pkCx("ppl-chip", on && "is-on")}
              aria-pressed={on}
              onClick={() => {
                const next = pickChip(chip.id, c);
                // a chip is a browse: it ends the search
                if (searching) c.setQ("");
                c.setChip(next.chip);
                c.setShow(next.show);
              }}
              data-ppl-chip={chip.id}
            >
              {chip.label}
            </PkGlass>
          );
        })}
      </PkChips>
      {down.length ? (
        <PkSection
          title="Needs you"
          tone="late"
          count={down.length}
          className="ppl-sec"
        >
          {down.map(row)}
        </PkSection>
      ) : null}
      {groups.map((g) => (
        <PkSection
          key={g.id}
          title={g.label}
          count={g.items.length}
          className="ppl-sec"
        >
          {g.items.map(row)}
        </PkSection>
      ))}
      {aiHits.length ? (
        <PkSection title="AI tools" count={aiHits.length} className="ppl-sec">
          {aiHits.map(aiRow)}
        </PkSection>
      ) : null}
      {tgShown && tg ? (
        <TelegramPhoneRow
          configured={tg.configured}
          linked={tg.linked}
          onChanged={telegram.refetch}
        />
      ) : null}
      {!c.shown.length && !tgShown && !aiHits.length ? (
        <PkEmpty
          line={
            c.q.trim()
              ? `Nothing matches “${c.q.trim()}”.`
              : c.show === "connected"
                ? "Nothing is connected yet."
                : "Try another word or category."
          }
          action={
            <PkButton
              kind="chip"
              onClick={() => {
                c.setQ("");
                c.setChip("all");
                c.setShow("all");
              }}
              data-ppl-clear=""
            >
              Show all
            </PkButton>
          }
        />
      ) : null}
    </PhoneState>
  );

  const aiTab = c.locked ? (
    <PkGlass className="ppl-promo" data-ppl-ai-promo="">
      <PkHueTile icon={<LuLock size={18} aria-hidden />} size={40} />
      <span className="ppl-promo-title">Bring Needt into your AI tools</span>
      <span className="ppl-promo-line">
        Your tasks, calendar and notes {"—"} right where you already ask
        questions.
      </span>
      {/* No buttons to buy or try Pro in a store build. */}
      {store ? null : (
        <>
          <PkButton
            kind="primary"
            block
            onClick={() => openPaywall("AI tools")}
            data-ppl-promo-try=""
          >
            {offersTrial(plan.data)
              ? `Try Pro free for ${P.trialDays} days`
              : "Get Pro"}
          </PkButton>
          <PkButton block onClick={() => openPaywall()} data-ppl-promo-plans="">
            See plans
          </PkButton>
        </>
      )}
    </PkGlass>
  ) : (
    <div className="ppl-list" data-ppl-ai-list="" tabIndex={-1}>
      <span className="ppl-row-meta">
        Needt MCP — use your tasks, calendar and notes in your favourite AI.
      </span>
      {visibleTools(c).map(aiRow)}
      <PkSection
        title="Connected apps"
        count={c.mcp.apps?.length || undefined}
        className="ppl-sec"
      >
        {c.mcp.apps === null ? (
          <span className="ppl-row-meta" data-ppl-apps-loading="">
            Loading connected apps…
          </span>
        ) : c.mcp.failed && !c.mcp.apps.length ? (
          <PplRow
            title="Could not load connected apps"
            meta="Check your connection and try again."
            tone="late"
            action={
              <PkButton
                kind="chip"
                onClick={() => void c.mcp.reload()}
                data-ppl-apps-retry=""
              >
                Try again
              </PkButton>
            }
            data={{ "data-ppl-apps-failed": "" }}
          />
        ) : c.mcp.apps.length ? (
          c.mcp.apps.map((a) => (
            <PplRow
              key={a.id}
              lead={<PplTile slug={appBrand(a.clientName) ?? a.clientName} />}
              title={a.clientName}
              meta={[scopeChips(a.scopes).join(", "), appUsed(a)].join(" · ")}
              action={
                <PkButton
                  kind="chip"
                  onClick={() => setAppBye(a)}
                  data-ppl-app-bye={a.id}
                >
                  Disconnect
                </PkButton>
              }
              data={{ "data-ppl-app": a.id }}
            />
          ))
        ) : (
          <span className="ppl-row-meta" data-ppl-ai-empty="">
            No apps signed in yet. Connect one above and it shows up here.
          </span>
        )}
      </PkSection>
    </div>
  );

  // The first-visit guide, on the title row: it is not a form row, so it keeps
  // out of the stack of tabs, search and chips.
  const setUp =
    c.tab === "apps" && loaded ? (
      <PkButton
        kind="chip"
        className="ppl-setup-open"
        onClick={c.onboarding.open}
        data-ppl-setup-open=""
      >
        Set up
      </PkButton>
    ) : null;

  const closeAcct = () => setAcctKey(null);
  const aBusy = !!A && c.busy === A.key;
  const aMeta = A
    ? A.state === "connected"
      ? (A.account ?? A.name)
      : A.state === "disconnected"
        ? (A.detail ?? "Lost access")
        : (CATEGORY_LABEL[A.category] ?? A.category)
    : null;

  // The first-visit setup takes the whole screen, on the sky.
  if (c.onboarding.run) return <SetupLayer c={c} />;

  return (
    <>
      <PkScreen
        screen="connections"
        title="Connections"
        sub={connectionsSub(c.items, c.tab, loaded, c.mcp.apps?.length ?? 0)}
        right={setUp}
        head={tabs}
        headClass={c.tab === "apps" ? "ppl-conn-head" : undefined}
      >
        {c.tab === "apps" ? appsTab : aiTab}
      </PkScreen>

      {/* one account: what it gives, its status, its actions */}
      <PkSheet
        open={!!acctNow}
        onClose={closeAcct}
        title={A?.name ?? ""}
        label={A?.name ?? "Account"}
        className="ppl-acct"
        meta={aMeta}
        head={
          A ? (
            <span className="ppl-sheet-tile">
              <PplTile slug={A.slug} size={44} />
            </span>
          ) : null
        }
        footer={
          !A ? null : A.state === "connected" ? (
            <>
              {canChooseLists(A) ? (
                <PkButton
                  disabled={aBusy}
                  onClick={() => {
                    closeAcct();
                    c.openTasksLists(A);
                  }}
                  data-ppl-lists={A.slug}
                >
                  Choose lists
                </PkButton>
              ) : null}
              {canSyncNow(A) ? (
                <PkButton
                  disabled={aBusy}
                  onClick={() => {
                    closeAcct();
                    void c.syncNow(A);
                  }}
                  data-ppl-sync={A.slug}
                >
                  Sync now
                </PkButton>
              ) : null}
              <PkButton
                className="ppl-danger-q"
                disabled={aBusy}
                onClick={() => c.setConfirm(A)}
                data-ppl-disconnect={A.slug}
              >
                Disconnect
              </PkButton>
            </>
          ) : (
            <PkButton
              kind="primary"
              disabled={aBusy}
              onClick={() => {
                closeAcct();
                void c.connect(A);
              }}
              data-ppl-acct-connect=""
            >
              {A.state === "disconnected" ? "Reconnect" : "Connect"}
            </PkButton>
          )
        }
      >
        {A ? (
          <div className="ppl-acct-body">
            <p className="ppl-gives">{A.description}</p>
            <div className="ppl-glist">
              <div className="ppl-kv">
                <span>Status</span>
                <span
                  className={`ppl-kv-v is-${A.state}`}
                  data-ppl-status={A.state}
                >
                  {statusWord(A.state, aBusy)}
                </span>
              </div>
              {A.account ? (
                <div className="ppl-kv">
                  <span>Account</span>
                  <span className="ppl-kv-v">{A.account}</span>
                </div>
              ) : null}
              {A.state === "connected" && syncLine(A, c.syncing === A.key) ? (
                <div className="ppl-kv">
                  <span>Sync</span>
                  <span className="ppl-kv-v" data-ppl-sync-line="">
                    {syncLine(A, c.syncing === A.key)}
                  </span>
                </div>
              ) : null}
              <div className="ppl-kv">
                <span>Kind</span>
                <span className="ppl-kv-v">
                  {CATEGORY_LABEL[A.category] ?? A.category}
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </PkSheet>

      <PkSheet
        open={!!c.confirm}
        onClose={() => c.setConfirm(null)}
        className="ppl-confirm"
        title={C ? disconnectTitle(C) : ""}
        meta={C ? disconnectText(C) : null}
        footer={
          <>
            <PkButton onClick={() => c.setConfirm(null)}>Cancel</PkButton>
            <PkButton
              kind="primary"
              className="ppl-danger"
              disabled={!!C && c.busy === C.key}
              onClick={() => {
                if (!C) return;
                // the account sheet behind it closes once the write is done
                void c.disconnect(C).then((ok) => {
                  if (ok) closeAcct();
                });
              }}
              data-ppl-bye=""
            >
              Disconnect
            </PkButton>
          </>
        }
      />

      <PkSheet
        open={!!appBye}
        onClose={() => setAppBye(null)}
        className="ppl-confirm"
        title={B ? `Disconnect ${B.clientName}?` : ""}
        meta={
          B
            ? `${B.clientName} loses access to your Needt at once. To use it again, connect it and allow it again.`
            : null
        }
        footer={
          <>
            <PkButton onClick={() => setAppBye(null)}>Cancel</PkButton>
            <PkButton
              kind="primary"
              className="ppl-danger"
              disabled={appGoing}
              onClick={async () => {
                if (!B) return;
                setAppGoing(true);
                const ok = await c.mcp.disconnectApp(B);
                setAppGoing(false);
                // A failure keeps the confirm open, the button live again.
                if (!ok) return;
                setAppBye(null);
                // Its row is gone: the next app's Disconnect, else the list.
                refocus("[data-ppl-app-bye]", "[data-ppl-ai-list]");
              }}
              data-ppl-app-confirm=""
            >
              Disconnect
            </PkButton>
          </>
        }
      />

      <PkSheet
        open={!!c.setup}
        onClose={() => c.setSetup(null)}
        detents={[0.92]}
        title="Connect an AI tool"
        label="Connect an AI tool"
        className="ppl-acct"
        footer={
          <PkButton
            kind="primary"
            onClick={() => {
              c.setSetup(null);
              void c.mcp.reload();
            }}
            data-ppl-ai-done=""
          >
            Done
          </PkButton>
        }
      >
        {c.setup ? <AiSetup id={c.setup} mcp={c.mcp} /> : null}
      </PkSheet>

      <PkSheet
        open={c.api}
        onClose={() => c.setApi(false)}
        detents={[0.92]}
        title={strings.apiTitle}
        label={strings.apiTitle}
        className="ppl-acct"
        footer={
          <PkButton
            kind="primary"
            onClick={() => {
              c.setApi(false);
              void c.mcp.reload();
            }}
            data-ppl-api-done=""
          >
            Done
          </PkButton>
        }
      >
        {c.api ? <ApiAccess mcp={c.mcp} /> : null}
      </PkSheet>

      {/* Google Tasks: which lists come into Needt, as on the desktop */}
      <PkSheet
        open={!!c.tasksLists}
        onClose={c.closeTasksLists}
        detents={[0.92]}
        title={strings.tasksTitle}
        label={strings.tasksTitle}
        className="ppl-acct"
        footer={
          <PkButton
            kind="primary"
            onClick={c.closeTasksLists}
            data-ppl-lists-done=""
          >
            {strings.tasksDone}
          </PkButton>
        }
      >
        {c.tasksLists?.accountId ? (
          <GoogleTasksLists
            providerId={c.tasksLists.accountId}
            onReconnect={() => {
              const item = c.tasksLists;
              c.closeTasksLists();
              if (item) void c.connect(item);
            }}
          />
        ) : null}
      </PkSheet>

      {/* Apple / iCloud takes a CalDAV login, as on the desktop */}
      <PkSheet
        open={c.caldav}
        onClose={() => c.setCaldav(false)}
        detents={[0.92]}
        title={strings.caldavTitle}
        label={strings.caldavTitle}
        className="ppl-acct"
      >
        {c.caldav ? (
          <CalDavForm
            onSuccess={c.caldavDone}
            onCancel={() => c.setCaldav(false)}
          />
        ) : null}
      </PkSheet>
    </>
  );
}
