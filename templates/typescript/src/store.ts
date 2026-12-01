// Business logic with no MCP imports, so it is easy to unit test.

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
}

export const MAX_TITLE = 200;
export const MAX_BODY = 20_000;

export class NoteStore {
  private notes = new Map<string, Note>();
  private nextId = 1;

  add(title: string, body: string, tags: string[] = []): Note {
    const t = title.trim();
    const b = body.trim();
    if (!t) throw new Error("title must not be empty");
    if (t.length > MAX_TITLE) throw new Error(`title is longer than ${MAX_TITLE} characters`);
    if (b.length > MAX_BODY) throw new Error(`body is longer than ${MAX_BODY} characters`);
    const cleanTags = [...new Set(tags.map((x) => x.trim().toLowerCase()).filter(Boolean))].sort();
    const note: Note = { id: String(this.nextId++), title: t, body: b, tags: cleanTags };
    this.notes.set(note.id, note);
    return note;
  }

  get(id: string): Note | undefined {
    return this.notes.get(id);
  }

  search(query: string, limit = 5, tag?: string): Note[] {
    if (limit < 1 || limit > 50) throw new Error("limit must be between 1 and 50");
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: Array<[number, Note]> = [];
    for (const note of this.notes.values()) {
      if (tag && !note.tags.includes(tag.toLowerCase())) continue;
      const hay = `${note.title} ${note.body}`.toLowerCase();
      const score = words.length ? words.reduce((s, w) => s + hay.split(w).length - 1, 0) : 1;
      if (score > 0) scored.push([score, note]);
    }
    scored.sort((a, b) => b[0] - a[0] || Number(a[1].id) - Number(b[1].id));
    return scored.slice(0, limit).map(([, n]) => n);
  }

  delete(id: string): boolean {
    return this.notes.delete(id);
  }

  all(): Note[] {
    return [...this.notes.values()];
  }
}
