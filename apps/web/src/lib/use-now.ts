"use client";

import { useState } from "react";

/** Wall-clock time (ms) captured once when the component mounts, so rendering stays pure. */
export function useNow(): number {
  const [now] = useState(() => Date.now());
  return now;
}
