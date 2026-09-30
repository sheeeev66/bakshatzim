import { googleMockEnabled } from "../config";
import { MockGoogle } from "./mock";
import { realGoogle } from "./real";
import type { GoogleApi } from "./types";

const g = globalThis as unknown as { __bkMock?: MockGoogle };

/** Production always gets the real client; a mock is only possible with explicit dev opt-in. */
export function getGoogle(): GoogleApi {
  if (googleMockEnabled()) return (g.__bkMock ??= new MockGoogle());
  return realGoogle;
}
