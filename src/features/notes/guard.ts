import { useEffect } from "react";
import type { UI } from "@/domain/model";

export function useGuard(
  { guard }: UI,
  leave: () => Promise<boolean>,
  dirty: boolean,
) {
  useEffect(() => {
    guard(leave);
    return () => guard(null);
  }, [leave, guard]);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
