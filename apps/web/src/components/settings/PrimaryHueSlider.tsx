"use client";

import { Slider } from "@base-ui/react/slider";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { normalizePrimaryHue } from "../../hooks/primaryHue.logic";
import { usePrimaryHue } from "../../hooks/usePrimaryHue";
import { cn } from "../../lib/utils";

export function PrimaryHueSlider({ className }: { className?: string }) {
  const { hue, previewHue, setHue } = usePrimaryHue();
  const [expanded, setExpanded] = useState(false);
  const [draftHue, setDraftHue] = useState(hue);
  const [dragging, setDragging] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const labelId = useId();

  useEffect(() => {
    if (!dragging) setDraftHue(hue);
  }, [dragging, hue]);

  const collapse = useCallback(() => {
    if (dragging) return;
    setExpanded(false);
  }, [dragging]);

  useEffect(() => {
    if (!expanded) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (dragging) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrapperRef.current?.contains(target)) return;
      setExpanded(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        collapse();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [collapse, dragging, expanded]);

  if (!expanded) {
    return (
      <div
        ref={wrapperRef}
        className={cn(
          "inline-flex shrink-0 items-center [--thumb-size:--spacing(5)] sm:[--thumb-size:--spacing(4)]",
          className,
        )}
      >
        <button
          type="button"
          aria-label="Change primary color"
          aria-expanded={false}
          aria-controls={labelId}
          className="size-(--thumb-size) shrink-0 cursor-pointer rounded-full bg-primary outline-none transition-transform duration-150 hover:scale-125 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background active:scale-110"
          onClick={() => {
            setDraftHue(hue);
            setExpanded(true);
          }}
        />
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className={cn(
        "inline-flex shrink-0 items-center overflow-visible [--thumb-size:--spacing(5)] sm:[--thumb-size:--spacing(4)]",
        className,
      )}
      onBlur={(event) => {
        if (dragging) return;
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setExpanded(false);
      }}
    >
      <Slider.Root
        id={labelId}
        value={draftHue}
        min={0}
        max={360}
        step={0.1}
        largeStep={10}
        aria-label="Primary color hue"
        thumbAlignment="center"
        className="relative flex h-[calc(var(--thumb-size)+2px)] w-40 touch-none items-center select-none outline-none"
        onValueChange={(value) => {
          const next = typeof value === "number" ? value : value[0];
          if (typeof next !== "number") return;
          const normalized = normalizePrimaryHue(next);
          setDraftHue(normalized);
          setDragging(true);
          previewHue(normalized);
        }}
        onValueCommitted={(value) => {
          const next = typeof value === "number" ? value : value[0];
          if (typeof next !== "number") return;
          const normalized = normalizePrimaryHue(next);
          setDraftHue(normalized);
          setHue(normalized);
          setDragging(false);
        }}
      >
        <Slider.Control
          className="flex h-full w-full items-center overflow-visible rounded-full bg-primary-soft p-px"
          data-slot="primary-hue-slider-control"
        >
          <Slider.Track className="relative h-full w-full grow overflow-visible rounded-full">
            <Slider.Thumb
              className={cn(
                "block aspect-square h-full rounded-full bg-primary ring-2 ring-primary-soft outline-none will-change-transform",
                "[transition:scale_.1s] hover:scale-125 focus-visible:scale-125 data-dragging:scale-125",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              )}
              data-slot="primary-hue-slider-thumb"
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  );
}
