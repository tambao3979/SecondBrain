"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Image from "next/image";
import {
  Archive,
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  ChevronsUpDown,
  CircleCheck,
  Clock3,
  ImagePlus,
  Inbox,
  LogOut,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  SunMedium,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import type { Panel, Screen, UI, Workspace } from "@/domain/model";
import { api, message } from "./client";
import { clock, reminders } from "@/domain/today";
import { Today } from "./Today";
import { Settings, Trash } from "./Settings";
import { Landscape } from "./Landscape";
import { NotePage, Capture, Editor } from "./notes";
import { BatchReview } from "./notes/BatchReview";
import { ProposalQueue } from "./notes/ProposalQueue";
import {
  clearRecovery,
  hasCaptureRecovery,
  hasNoteRecovery,
} from "./notes/recovery";
import { ImageReview, Upload } from "./images";
import { ActionForm, Calendar } from "./calendar";
import { Planner } from "./planner";

function Brand() {
  return (
    <div className="brand row">
      <Image src="/icon.svg" alt="" width={36} height={36} unoptimized />
      Second Brain
    </div>
  );
}
export function Login({ demo, ready }: { demo: boolean; ready: boolean }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(
      e.currentTarget,
      (e.nativeEvent as SubmitEvent).submitter,
    );
    try {
      await api("login", Object.fromEntries(form));
      location.replace("/");
    } catch (err) {
      setBusy(false);
      setError(message(err));
    }
  }
  return (
    <main className="login">
      <section className="welcome">
        <Brand />
        <div>
          <h1>
            Một nơi để ghi nhớ.
            <br />
            Một ngày có kế hoạch.
          </h1>
          <p>Từ ý tưởng đầu tiên đến lịch làm việc của bạn.</p>
        </div>
        <Landscape />
      </section>
      <section className="loginArea">
        <form onSubmit={submit} className="stack">
          <h2>{demo ? "Dùng thử Second Brain" : "Đăng nhập"}</h2>
          {demo ? (
            <>
              <p className="muted">
                Bản demo cục bộ · 08:10 ngày 15/03/2027. Mọi dữ liệu sẽ mất khi
                tắt máy chủ demo. Chỉ dùng ảnh và ghi chú mẫu.
              </p>
              <button
                className="btn"
                name="email"
                value="an@example.test"
                disabled={busy}
              >
                Mở không gian của An <ArrowRight size={18} />
              </button>
              <button
                className="btn secondary"
                name="email"
                value="binh@example.test"
                disabled={busy}
              >
                Mở không gian của Bình
              </button>
            </>
          ) : ready ? (
            <>
              <p className="muted">Dùng tài khoản riêng đã được cấp quyền.</p>
              <label className="field">
                Email
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                />
              </label>
              <label className="field">
                Mật khẩu
                <input
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                />
              </label>
              <button disabled={busy} className="btn">
                {busy ? "Đang đăng nhập…" : "Đăng nhập"}
                <ArrowRight size={17} />
              </button>
            </>
          ) : (
            <>
              <p>
                Máy chủ chưa cấu hình Supabase. Xem hướng dẫn trong README để
                kết nối tài khoản và kho riêng.
              </p>
              <p className="muted">
                Để dùng thử với dữ liệu mẫu, chạy <code>npm run demo</code> thay
                vì máy chủ hiện tại.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </form>
      </section>
    </main>
  );
}
const pages: Record<Screen, string> = {
  today: "Hôm nay",
  inbox: "Hộp thư",
  calendar: "Lịch",
  library: "Kho kiến thức",
  search: "Tìm kiếm",
  trash: "Thùng rác",
  settings: "Cài đặt",
};
const nav = [
  ["today", SunMedium],
  ["inbox", Inbox],
  ["calendar", CalendarDays],
  ["library", Archive],
] as const;
const titles: Record<Panel["kind"], string> = {
  batch: "Sắp xếp ghi chú",
  capture: "Ghi nhanh",
  task: "Việc cần làm",
  event: "Sự kiện",
  upload: "Thêm ảnh",
  image: "Ảnh & phân tích",
  quick: "Nhập nhanh",
  note: "Chi tiết ghi chú",
  planner: "Xếp lịch",
};
function Detail({ panel: p, ui }: { panel: Panel; ui: UI }) {
  switch (p.kind) {
    case "batch":
      return <BatchReview ui={ui} notes={p.notes} />;
    case "capture":
      return <Capture ui={ui} text={p.text} />;
    case "note":
      return <Editor ui={ui} id={p.id} match={p.match} />;
    case "upload":
      return <Upload ui={ui} file={p.file} noteId={p.noteId} />;
    case "image":
      return <ImageReview ui={ui} id={p.id} />;
    case "planner":
      return <Planner ui={ui} taskId={p.taskId} />;
    default:
      return <ActionForm panel={p} ui={ui} />;
  }
}
function Dialog({ panel, ui }: { panel: Panel; ui: UI }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    if (["quick", "capture", "task", "event"].includes(panel.kind))
      el.querySelector<HTMLElement>(
        ".detailBody textarea, .detailBody input",
      )?.focus();
    if (panel.kind === "note" && panel.match)
      el.querySelector("textarea")?.focus();
    return () => el.close();
  }, [panel]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="detail-title"
      className={"detail " + panel.kind}
      onCancel={(e) => {
        e.preventDefault();
        ui.open(null);
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          e.clientX < e.currentTarget.getBoundingClientRect().left
        )
          ui.open(null);
      }}
    >
      <header className="between">
        <h2 id="detail-title">{titles[panel.kind]}</h2>
        <button
          className="icon"
          aria-label="Đóng"
          onClick={() => ui.open(null)}
        >
          <X size={20} />
        </button>
      </header>
      <div className="detailBody">
        <Detail ui={ui} panel={panel} />
      </div>
    </dialog>
  );
}
export function Desk({ initial }: { initial: Workspace }) {
  const [data, setData] = useState(initial),
    [screen, setScreen] = useState<Screen>("today"),
    [panel, setPanel] = useState<Panel | null>(null),
    [query, setQuery] = useState(""),
    [notice, setNotice] = useState(""),
    [recoverable, setRecoverable] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [syncError, setSyncError] = useState(""),
    [menu, setMenu] = useState(""),
    [serial, setSerial] = useState(0);
  const search = useRef<HTMLInputElement>(null),
    guardRef = useRef<Parameters<UI["guard"]>[0]>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    latestRead = useRef<Promise<void> | undefined>(undefined);
  const guard = useCallback<UI["guard"]>((fn) => {
    guardRef.current = fn;
  }, []);
  const toast = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(""), 4500);
  }, []);
  // Editors distinguish a failed write from a failed read after commit.
  const refresh = useCallback(() => {
    // A background sync can overtake a read after a write. The caller must
    // observe the newer read's result, not an early (false) success.
    const read: Promise<void> = api<Workspace>("workspace").then(
      (result) => {
        if (latestRead.current !== read) return latestRead.current;
        if (result.workspaceId !== initial.workspaceId) {
          clearRecovery();
          location.reload();
          return;
        }
        setData(result);
        setSyncError("");
      },
      (error) => {
        if (latestRead.current !== read) return latestRead.current;
        setSyncError(message(error));
        throw error;
      },
    );
    latestRead.current = read;
    return read;
  }, [initial.workspaceId]);
  async function syncNow() {
    setRefreshing(true);
    try {
      await refresh();
      toast("Đã cập nhật dữ liệu.");
    } catch (error) {
      toast(message(error));
    } finally {
      setRefreshing(false);
    }
  }
  const change = useCallback(
    async (p: Panel | null, page?: Screen) => {
      if (guardRef.current && !(await guardRef.current())) return false;
      const hash = p?.kind === "note" ? "#note-" + p.id : "";
      if (location.hash !== hash)
        history.replaceState(
          history.state,
          "",
          location.pathname + location.search + hash,
        );
      if (!p) setRecoverable(hasCaptureRecovery(initial.workspaceId));
      setMenu("");
      setSerial((n) => n + 1);
      setPanel(p);
      if (page) {
        setQuery("");
        setScreen(page);
        window.scrollTo(0, 0);
      }
      return true;
    },
    [initial.workspaceId],
  );
  const open = useCallback(
    (p: Panel | null) => {
      void change(p);
    },
    [change],
  );
  const go = useCallback(
    (s: Screen) => {
      void change(null, s);
    },
    [change],
  );
  useEffect(() => {
    function visit() {
      setRecoverable(hasCaptureRecovery(initial.workspaceId));
      const key = location.hash.slice("#note-".length);
      if (
        location.hash.startsWith("#note-") &&
        initial.notes.some(
          (n) =>
            n.id === key &&
            (!n.deleted_at || hasNoteRecovery(initial.workspaceId, key)),
        )
      )
        open({ kind: "note", id: key });
    }
    const frame = requestAnimationFrame(visit);
    window.addEventListener("hashchange", visit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", visit);
    };
  }, [initial, open]);
  const ui: UI = { data, go, open, refresh, toast, guard };
  const alerts = reminders(data);
  const name = data.demo
    ? data.email.startsWith("an@")
      ? "An"
      : "Bình"
    : data.email.split("@")[0];
  const count =
    data.notes.filter((n) => n.state === "inbox" && !n.deleted_at).length +
    data.proposals.length;
  useEffect(() => {
    const offline = () =>
      setSyncError("Mất kết nối. Dữ liệu trên màn hình có thể chưa cập nhật.");
    const update = () => {
      if (document.hidden) return;
      if (!navigator.onLine) return offline();
      void refresh().catch((err) => toast(message(err)));
    };
    const minutes = setInterval(update, 60000);
    const onPage = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", onPage);
    window.addEventListener("online", update);
    window.addEventListener("offline", offline);
    return () => {
      clearInterval(minutes);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", onPage);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", offline);
    };
  }, [refresh, toast]);
  useEffect(() => {
    const key = async (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (await change(null)) {
          requestAnimationFrame(() => {
            search.current?.focus();
            search.current?.select();
          });
        }
      }
      if (e.key === "Escape" && !panel) {
        setMenu("");
        search.current?.blur();
      }
    };
    const paste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0];
      if (
        file?.type.startsWith("image/") &&
        !e.defaultPrevented &&
        (!panel || panel.kind === "upload" || panel.kind === "note")
      ) {
        e.preventDefault();
        open({
          kind: "upload",
          file,
          noteId: panel?.kind === "note" ? panel.id : panel?.noteId,
        });
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("paste", paste);
    };
  }, [change, open, panel]);
  const toggle = (id: string) => setMenu((prev) => (prev === id ? "" : id));
  async function logout() {
    try {
      await api("logout", {});
      clearRecovery();
      location.replace("/");
    } catch (err) {
      toast(message(err));
    }
  }
  const addMenu = (
    <div className="popup addPopup">
      {(
        [
          ["capture", NotebookPen],
          ["task", CircleCheck],
          ["event", CalendarDays],
          ["upload", ImagePlus],
          ["quick", Zap],
        ] as const
      ).map(([kind, Icon]) => (
        <button key={kind} onClick={() => open({ kind })}>
          <Icon size={18} />
          {titles[kind]}
        </button>
      ))}
    </div>
  );
  const avatar = (
    <button
      className="avatar"
      onClick={() => toggle("account")}
      aria-label="Tài khoản"
    >
      {name[0].toUpperCase()}
    </button>
  );
  const account = (
    <div className="popup userPopup">
      <span className="small muted">{data.email}</span>
      <button onClick={() => go("settings")}>
        <Settings2 size={18} />
        Cài đặt
      </button>
      <button onClick={() => go("trash")}>
        <Trash2 size={18} />
        Thùng rác
      </button>
      <button onClick={logout}>
        <LogOut size={18} />
        Đăng xuất
      </button>
    </div>
  );
  return (
    <div className="desk" data-workspace={initial.workspaceId}>
      {menu && <div className="cover" onClick={() => setMenu("")} />}
      <aside className="sidebar">
        <Brand />
        <div className="menuSlot">
          <button
            className="btn add"
            onClick={() => toggle("add")}
            aria-label="Thêm mới"
            aria-expanded={menu === "add"}
          >
            <Plus size={20} />
            Thêm mới
          </button>
          {menu === "add" && addMenu}
        </div>
        <nav>
          {nav.map(([s, Icon]) => (
            <button
              key={s}
              className={s === screen ? "active" : ""}
              aria-current={s === screen ? "page" : undefined}
              onClick={() => go(s)}
            >
              <Icon size={21} />
              <span>{pages[s]}</span>
              {s === "inbox" && count > 0 && <small>{count}</small>}
            </button>
          ))}
        </nav>
        <div className="sideBottom">
          <button className="ghost" onClick={() => go("settings")}>
            <Settings2 size={19} />
            Cài đặt
          </button>
          <button className="ghost" onClick={() => go("trash")}>
            <Trash2 size={19} />
            Thùng rác
          </button>
          <div className="userRow row">
            {avatar}
            <button className="user between" onClick={() => toggle("account")}>
              <span>
                <b>{name}</b>
                <small className="muted">Không gian cá nhân</small>
              </span>
              <ChevronsUpDown size={16} />
            </button>
            {menu === "account" && account}
          </div>
        </div>
      </aside>
      <div className="surface">
        <header className="topbar">
          <div className="row searchBox">
            <Search size={18} />
            <input
              aria-label="Tìm ghi chú"
              placeholder="Tìm ghi chú…"
              title="Tìm theo tiêu đề, nội dung, thẻ hoặc URL nguồn"
              ref={search}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setScreen("search");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") setScreen("search");
              }}
            />
            {query ? (
              <button
                className="ghost"
                aria-label="Xóa tìm kiếm"
                onClick={() => setQuery("")}
              >
                <X size={16} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </div>
          {data.demo && (
            <span
              title="Dữ liệu mẫu sẽ mất khi tắt máy chủ demo"
              className="badge demo"
            >
              Demo
            </span>
          )}
          <button
            className="icon"
            aria-label="Đồng bộ ngay"
            title="Đồng bộ ngay"
            disabled={refreshing}
            onClick={syncNow}
          >
            <RefreshCw size={18} className={refreshing ? "syncing" : ""} />
          </button>
          <div className="menuSlot">
            <button
              className="icon"
              onClick={() => toggle("notify")}
              aria-label="Nhắc lịch"
            >
              <Bell size={20} />
              {alerts.length > 0 && <span className="ping" />}
            </button>
            {menu === "notify" && (
              <div className="popup alerts">
                <b>Nhắc lịch</b>
                <span className="muted small">
                  {!alerts.length ? "Không có nhắc lịch mới." : "Sắp bắt đầu"}
                </span>
                {alerts.map((e) => (
                  <button
                    key={e.id}
                    onClick={() =>
                      open(
                        e.task_id
                          ? { kind: "task", id: e.task_id }
                          : { kind: "event", id: e.id },
                      )
                    }
                  >
                    {clock(e.starts_at)} · {e.title}
                  </button>
                ))}
                <button onClick={() => go("settings")}>
                  <Clock3 size={16} />
                  Cài đặt nhắc lịch
                </button>
              </div>
            )}
          </div>
          <div className="mobileUser menuSlot">
            {avatar}
            {menu === "account" && account}
          </div>
        </header>
        <main className="content">
          {syncError && (
            <div className="remind between wrap syncWarning" role="status">
              <span>{syncError}</span>
              <button className="ghost" onClick={syncNow} disabled={refreshing}>
                Đồng bộ lại
              </button>
            </div>
          )}
          {recoverable && !panel && (
            <div className="remind between wrap" role="status">
              <span>Bạn có bản nháp Ghi nhanh trong tab này.</span>
              <button
                className="ghost"
                onClick={() => open({ kind: "capture" })}
              >
                Xem bản nháp
              </button>
            </div>
          )}
          {screen === "today" && data.proposals.length > 0 && (
            <button
              className="remind between reviewLink"
              onClick={() => go("inbox")}
            >
              <span className="row">
                <Send size={17} />
                {data.proposals.length} đề xuất Telegram chờ duyệt
              </span>
              <ArrowRight size={17} />
            </button>
          )}
          {alerts.map((e) => (
            <div className="remind between wrap" role="status" key={e.id}>
              <span>
                {clock(e.starts_at)} · {e.title} sắp bắt đầu
              </span>
              <button
                className="ghost"
                onClick={async () => {
                  try {
                    await api(
                      "calendar/" + e.id,
                      {
                        version: e.version,
                        dismiss: true,
                        requestId: crypto.randomUUID(),
                      },
                      "PATCH",
                    );
                    await refresh();
                  } catch (err) {
                    toast(message(err));
                  }
                }}
              >
                <Check size={17} />
                Đã xem
              </button>
            </div>
          ))}
          {screen !== "today" && <h1 className="pageTitle">{pages[screen]}</h1>}
          {screen === "inbox" && <ProposalQueue ui={ui} />}
          {screen === "today" ? (
            <Today ui={ui} name={name} />
          ) : screen === "calendar" ? (
            <Calendar ui={ui} />
          ) : screen === "settings" ? (
            <Settings ui={ui} />
          ) : screen === "trash" ? (
            <Trash ui={ui} />
          ) : (
            <NotePage ui={ui} screen={screen} key={screen} query={query} />
          )}
        </main>
      </div>
      {panel && <Dialog key={serial} ui={ui} panel={panel} />}
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
    </div>
  );
}
