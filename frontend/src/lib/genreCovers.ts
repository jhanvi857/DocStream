export const COVERS = {
  research: ["research-01", "research-02", "research-03"],
  meeting: ["meeting-01", "meeting-02", "meeting-03"],
  ideas: ["ideas-01", "ideas-02", "ideas-03"],
  story: ["story-01", "story-02", "story-03"],
  project: ["project-01", "project-02", "project-03"],
  personal: ["personal-01", "personal-02", "personal-03"],
  notes: ["notes-01", "notes-02"],
} as const;

export type CoverCategory = keyof typeof COVERS;

export interface CoverAsset {
  id: string;
  src: string;
  variant: "arch" | "mountain" | "plant";
  label: string;
}

const COVER_ASSETS: Record<string, CoverAsset> = {
  "research-01": { id: "research-01", src: "/assets/cover-mountain.jpg", variant: "mountain", label: "Research" },
  "research-02": { id: "research-02", src: "/assets/cover-hills.jpg", variant: "arch", label: "Research" },
  "research-03": { id: "research-03", src: "/assets/cover-canyon.jpg", variant: "mountain", label: "Research" },

  "meeting-01": { id: "meeting-01", src: "/assets/cover-plant.jpg", variant: "plant", label: "Meeting Notes" },
  "meeting-02": { id: "meeting-02", src: "/assets/cover-leaves.jpg", variant: "plant", label: "Meeting Notes" },
  "meeting-03": { id: "meeting-03", src: "/assets/cover-silk.jpg", variant: "arch", label: "Meeting Notes" },

  "ideas-01": { id: "ideas-01", src: "/assets/cover-dunes.jpg", variant: "mountain", label: "Ideas" },
  "ideas-02": { id: "ideas-02", src: "/assets/cover-silk.jpg", variant: "arch", label: "Ideas" },
  "ideas-03": { id: "ideas-03", src: "/assets/cover-canyon.jpg", variant: "mountain", label: "Ideas" },

  "story-01": { id: "story-01", src: "/assets/cover-dusk.jpg", variant: "mountain", label: "Story / Drama" },
  "story-02": { id: "story-02", src: "/assets/cover-hills.jpg", variant: "arch", label: "Story / Drama" },
  "story-03": { id: "story-03", src: "/assets/cover-coast.jpg", variant: "mountain", label: "Story / Drama" },

  "project-01": { id: "project-01", src: "/assets/cover-architecture.jpg", variant: "arch", label: "Project" },
  "project-02": { id: "project-02", src: "/assets/cover-colonnade.jpg", variant: "arch", label: "Project" },
  "project-03": { id: "project-03", src: "/assets/hero-arch.jpg", variant: "arch", label: "Project" },

  "personal-01": { id: "personal-01", src: "/assets/cover-silk.jpg", variant: "arch", label: "Personal" },
  "personal-02": { id: "personal-02", src: "/assets/cover-coast.jpg", variant: "mountain", label: "Personal" },
  "personal-03": { id: "personal-03", src: "/assets/cover-leaves.jpg", variant: "plant", label: "Personal" },

  "notes-01": { id: "notes-01", src: "/assets/cover-plant.jpg", variant: "plant", label: "Notes" },
  "notes-02": { id: "notes-02", src: "/assets/cover-mountain.jpg", variant: "mountain", label: "Notes" },
};

export function detectCategory(title: string): CoverCategory {
  const t = (title || "").toLowerCase();
  if (/\b(meeting|standup|sync|agenda|minutes|1:1|review)\b/.test(t)) return "meeting";
  if (/\b(research|paper|study|thesis|distributed|science|analysis)\b/.test(t)) return "research";
  if (/\b(idea|brainstorm|spark|concept|draft)\b/.test(t)) return "ideas";
  if (/\b(story|drama|script|play|novel|fiction|poem|scene)\b/.test(t)) return "story";
  if (/\b(project|product|strategy|roadmap|spec|launch|architecture|college|course)\b/.test(t)) return "project";
  if (/\b(personal|journal|diary|travel|trip|reflection)\b/.test(t)) return "personal";
  return "notes";
}

export function pickCover(cat: CoverCategory, docId: string): CoverAsset {
  const list = COVERS[cat];
  let h = 0;
  for (const c of docId || "doc") {
    h = (h * 31 + c.charCodeAt(0)) >>> 0;
  }
  const key = list[h % list.length];
  return COVER_ASSETS[key] || COVER_ASSETS["notes-01"];
}
