import type { Readable } from "node:stream";

export function readStdioLines(
  input: Readable,
  onLine: (line: string) => void,
  onClose?: () => void,
): { close: () => void } {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let rest = "";
  let scanned = 0;
  let open = true;
  const deliver = (line: string) => onLine(line.endsWith("\r") ? line.slice(0, -1) : line);
  const take = (text: string) => {
    rest += text;
    for (let newline = rest.indexOf("\n", scanned); open && newline !== -1; newline = rest.indexOf("\n")) {
      const line = rest.slice(0, newline);
      rest = rest.slice(newline + 1);
      scanned = 0;
      deliver(line);
    }
    scanned = rest.length;
  };
  const onData = (chunk: string | Buffer) => take(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
  const onEnd = () => {
    take(decoder.decode());
    if (open && rest) deliver(rest);
    close();
  };
  function close() {
    if (!open) return;
    open = false;
    rest = "";
    input.off("data", onData);
    input.off("end", onEnd);
    input.pause();
    onClose?.();
  }
  input.on("data", onData);
  input.on("end", onEnd);
  return { close };
}
