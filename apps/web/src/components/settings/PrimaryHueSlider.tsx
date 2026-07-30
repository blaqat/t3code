"use client";

import { useEffect, useRef, useState } from "react";
import { normalizePrimaryHue } from "../../hooks/primaryHue.logic";
import { usePrimaryHue } from "../../hooks/usePrimaryHue";
import { cn } from "../../lib/utils";

export function PrimaryHueSlider({ className }: { className?: string }) {
  const { hue, previewHue, setHue } = usePrimaryHue();
  const [draftHue, setDraftHue] = useState(hue);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!draggingRef.current) setDraftHue(hue);
  }, [hue]);

  return (
    <div className={cn("flex w-full items-center gap-3 sm:w-52", className)}>
      <div aria-hidden className="size-8 shrink-0 rounded-full bg-primary ring-1 ring-border" />
      <input
        aria-label="Primary color hue"
        className="primary-hue-slider min-w-0 flex-1"
        id="primary-hue"
        max={360}
        min={0}
        onChange={(event) => {
          const normalized = normalizePrimaryHue(Number(event.currentTarget.value));
          setDraftHue(normalized);
          setHue(normalized);
          draggingRef.current = false;
        }}
        onInput={(event) => {
          const normalized = normalizePrimaryHue(Number(event.currentTarget.value));
          setDraftHue(normalized);
          previewHue(normalized);
        }}
        onPointerDown={() => {
          draggingRef.current = true;
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        step={0.1}
        type="range"
        value={draftHue}
      />
    </div>
  );
}
