import css from "./notes.module.css";

type Props = {
  title?: string;
  body: string;
  uncertain: boolean;
  onRestore: () => void;
  onDiscard: () => void;
};

export function RecoveryPrompt({
  title,
  body,
  uncertain,
  onRestore,
  onDiscard,
}: Props) {
  return (
    <section
      className={"card stack " + css.editor}
      data-testid="recovery-prompt"
    >
      <strong>Khôi phục bản nháp trong tab này?</strong>
      <div className={css.compare}>
        {title && <b>{title}</b>}
        <p>{body}</p>
      </div>
      <p className="small muted">
        {uncertain
          ? "Lần lưu trước chưa có phản hồi. Bỏ bản nháp không hoàn tác nội dung đã gửi lên máy chủ."
          : "Bản nháp chỉ giữ văn bản trong tab này. Bỏ bản nháp không thay đổi ghi chú trên máy chủ."}
        {title !== undefined &&
          " Sau khi khôi phục, ghi chú sẽ tiếp tục tự lưu nếu không có xung đột."}
      </p>
      <div className="row wrap">
        <button
          className="btn"
          data-testid="recovery-restore"
          onClick={onRestore}
        >
          Khôi phục bản nháp
        </button>
        <button
          className="btn secondary"
          data-testid="recovery-discard"
          onClick={onDiscard}
        >
          Bỏ bản nháp
        </button>
      </div>
    </section>
  );
}

export function RecoveryWarning() {
  return (
    <p className="error" role="alert">
      Không thể cập nhật bản nháp trong tab này. Hãy lưu hoặc sao chép nội dung
      trước khi tải lại trang.
    </p>
  );
}
