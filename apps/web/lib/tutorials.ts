import manifest from "@/public/videos/manifest.json";

/** A recorded tutorial clip (written by tools/tutorial-videos/record.py). */
export interface Tutorial {
  id: string;
  title: string;
  seconds: number;
  bytes: number;
}

const clips: Tutorial[] = (manifest as { clips: Tutorial[] }).clips;

/** The clip for a help task, or undefined if it has not been recorded yet. */
export function tutorialFor(id: string): Tutorial | undefined {
  return clips.find((c) => c.id === id);
}
