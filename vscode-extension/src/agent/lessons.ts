import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

/**
 * What the team has learned: short rules saved from user corrections, from mistakes the engineers
 * find themselves, and from failed benchmark problems. The most relevant lessons are added to each
 * new question, so the same mistake is not repeated.
 *
 * This is memory, not model training: the AI model itself does not change. Lessons are plain JSON
 * the user can review and delete (command "URDT-PD: Review Learned Lessons").
 */

export type LessonSource = "user-correction" | "engineer" | "benchmark";

export interface Lesson {
  id: string;
  text: string;
  topic: string;
  source: LessonSource;
  engineer?: string;
  /** Workspace folder the lesson belongs to; empty = applies everywhere. */
  project?: string;
  created: string;
  /** How many times the lesson was given to the model. */
  uses: number;
}

const MAX_LESSONS = 500;
const STOP = new Set(
  "the a an and or of to in on for with by is are be as at from that this it its into than then can what how which when why you your my our we i me do does did use using please".split(" ")
);

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9.\-]*/g) || []).filter((t) => t.length > 1 && !STOP.has(t));
}

export class LessonStore {
  private lessons: Lesson[] = [];
  private readonly file: string;

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.file = path.join(storageDir, "lessons.json");
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf-8")) as Lesson[];
      this.lessons = Array.isArray(raw) ? raw.filter((l) => l && typeof l.text === "string") : [];
    } catch {
      this.lessons = [];
    }
  }

  private save(): void {
    fs.writeFileSync(this.file, JSON.stringify(this.lessons, null, 1), "utf-8");
  }

  public list(): Lesson[] {
    return [...this.lessons].sort((a, b) => b.created.localeCompare(a.created));
  }

  public add(input: { text: string; topic?: string; source: LessonSource; engineer?: string; project?: string }): Lesson {
    const text = input.text.replace(/\s+/g, " ").trim().slice(0, 600);
    const topic = (input.topic || text.split(/[.:;]/)[0]).replace(/\s+/g, " ").trim().slice(0, 80);
    // A near-identical lesson is updated instead of duplicated.
    const dup = this.lessons.find((l) => l.text.toLowerCase() === text.toLowerCase() && (l.project || "") === (input.project || ""));
    if (dup) {
      dup.created = new Date().toISOString();
      this.save();
      return dup;
    }
    const lesson: Lesson = {
      id: crypto.randomBytes(5).toString("hex"),
      text,
      topic,
      source: input.source,
      engineer: input.engineer,
      project: input.project || "",
      created: new Date().toISOString(),
      uses: 0,
    };
    this.lessons.push(lesson);
    if (this.lessons.length > MAX_LESSONS) {
      // Drop the least-used, oldest lessons first.
      this.lessons.sort((a, b) => b.uses - a.uses || b.created.localeCompare(a.created));
      this.lessons = this.lessons.slice(0, MAX_LESSONS);
    }
    this.save();
    return lesson;
  }

  public remove(id: string): void {
    this.lessons = this.lessons.filter((l) => l.id !== id);
    this.save();
  }

  public clear(): void {
    this.lessons = [];
    this.save();
  }

  /** Lessons that share meaningful words with the question; this project's lessons rank first. */
  public relevant(question: string, project: string | null, max = 5): Lesson[] {
    const q = new Set(tokens(question));
    if (q.size === 0) {
      return [];
    }
    const scored = this.lessons
      .filter((l) => !l.project || l.project === project)
      .map((l) => {
        const lt = tokens(`${l.topic} ${l.text}`);
        const hits = lt.filter((t) => q.has(t)).length;
        const score = hits / Math.sqrt(lt.length + 1) + (l.project && l.project === project ? 0.2 : 0) + (l.source === "user-correction" ? 0.1 : 0);
        return { l, hits, score };
      })
      .filter((x) => x.hits >= 2 || (x.hits >= 1 && q.size <= 3))
      .sort((a, b) => b.score - a.score)
      .slice(0, max)
      .map((x) => x.l);
    if (scored.length) {
      scored.forEach((l) => (l.uses += 1));
      this.save();
    }
    return scored;
  }

  public static format(lessons: Lesson[]): string {
    return lessons.map((l) => `- [${l.topic}] ${l.text} (from ${l.source}${l.engineer ? ", " + l.engineer : ""}, ${l.created.slice(0, 10)})`).join("\n");
  }
}
