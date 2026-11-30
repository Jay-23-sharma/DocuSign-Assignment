import { useEffect, useRef, type PointerEvent } from "react";
import {
  boxStyle,
  pagePoint,
  clauseRect,
  type Rect,
} from "../../components/pdf/fieldGeometry";

export type Mark = Rect & { page: number };
export type Issue = Mark & {
  id: number;
  name: string;
  label: string;
  question: string;
  status: string;
  messages: { author: string; body: string }[];
};
export type Discussion = { issues: Issue[]; paused: boolean };

export function Thread({ issue }: { issue: Issue }) {
  return (
    <div className="clause-thread">
      <strong>
        {issue.label || "Marked clause"} · Page {issue.page}
      </strong>
      <p>{issue.question}</p>
      {issue.messages.map((message, i) => (
        <p key={i}>
          <strong>{message.author === "sender" ? "Sender" : issue.name}</strong>{" "}
          · {message.body}
        </p>
      ))}
      <small>Status · {issue.status.replaceAll("_", " ")}</small>
    </div>
  );
}

export function Highlight({
  mark,
  scroll = false,
}: {
  mark: Mark;
  scroll?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll)
      ref.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [mark, scroll]);
  return (
    <div
      ref={ref}
      aria-label="Highlighted clause"
      className="clause-highlight"
      style={boxStyle(mark)}
    />
  );
}

export function MarkPage({
  page,
  mark,
  onMark,
}: {
  page: number;
  mark: Mark | null;
  onMark: (m: Mark) => void;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  function point(e: PointerEvent<HTMLDivElement>) {
    const p = pagePoint(
      e.clientX,
      e.clientY,
      e.currentTarget.getBoundingClientRect(),
    );
    return {
      x: Math.max(0, Math.min(0.999999, p.x)),
      y: Math.max(0, Math.min(0.999999, p.y)),
    };
  }
  function update(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    onMark({ page, ...clauseRect(start.current, point(e)) });
  }
  return (
    <div
      className="clause-marker"
      aria-label="Mark clause on page"
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = point(e);
        update(e);
      }}
      onPointerMove={(e) => {
        if (e.isPrimary) update(e);
      }}
      onPointerUp={(e) => {
        if (e.isPrimary) {
          update(e);
          start.current = null;
        }
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
    >
      {mark?.page === page && <Highlight mark={mark} />}
    </div>
  );
}
