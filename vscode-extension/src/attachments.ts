import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AttachedFile, AttachmentItem } from "./types";
import { getPrimaryWorkspaceRoot } from "./workspaceReader";

export const MAX_FOLDER_FILES = 25;
const MAX_FILE_CHARS = 12000;
const MAX_FILE_BYTES = 512 * 1024;
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "out", "build"]);
const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".webp", ".pdf", ".zip", ".gz", ".7z", ".rar", ".tar",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".pyc", ".class", ".jar", ".vsix", ".woff", ".woff2", ".ttf",
  ".otf", ".mp3", ".mp4", ".mov", ".wav", ".stl", ".step", ".stp", ".3mf", ".f3d", ".sldprt", ".pptx",
  ".docx", ".xlsx", ".psd", ".blend",
]);

function newId(): string {
  return crypto.randomBytes(5).toString("hex");
}

function displayPath(abs: string): string {
  const root = getPrimaryWorkspaceRoot();
  if (root && abs.startsWith(root)) {
    return path.relative(root, abs).replace(/\\/g, "/") || path.basename(abs);
  }
  return abs;
}

/** Reads a text file; returns null for binary / unreadable / oversized files. */
export function readTextFileSafe(abs: string): AttachedFile | null {
  try {
    if (BINARY_EXT.has(path.extname(abs).toLowerCase())) {
      return null;
    }
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
      return null;
    }
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) {
      return null; // NUL byte → binary
    }
    const text = buf.toString("utf-8");
    const truncated = text.length > MAX_FILE_CHARS;
    return {
      label: displayPath(abs),
      absPath: abs,
      content: truncated ? text.slice(0, MAX_FILE_CHARS) : text,
      truncated,
    };
  } catch {
    return null;
  }
}

/** Breadth-first walk collecting up to 25 non-binary text/code files. */
export function collectFolderFiles(rootDir: string, limit = MAX_FOLDER_FILES): AttachedFile[] {
  const out: AttachedFile[] = [];
  const queue: string[] = [rootDir];
  while (queue.length > 0 && out.length < limit) {
    const dir = queue.shift() as string;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (out.length >= limit) {
        break;
      }
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) {
          queue.push(abs);
        }
      } else if (ent.isFile()) {
        const f = readTextFileSafe(abs);
        if (f) {
          out.push(f);
        }
      }
    }
  }
  return out;
}

export async function pickFileAttachments(): Promise<AttachmentItem[]> {
  const root = getPrimaryWorkspaceRoot();
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    openLabel: "Attach to URDT-PD Chat",
    defaultUri: root ? vscode.Uri.file(root) : undefined,
  });
  const items: AttachmentItem[] = [];
  for (const uri of picked || []) {
    const f = readTextFileSafe(uri.fsPath);
    if (!f) {
      vscode.window.showWarningMessage(`URDT-PD: Skipped ${path.basename(uri.fsPath)} (binary or larger than 512 KB).`);
      continue;
    }
    items.push({ id: newId(), kind: "file", label: path.basename(uri.fsPath), detail: f.label, files: [f] });
  }
  return items;
}

export async function pickFolderAttachment(): Promise<AttachmentItem | null> {
  const root = getPrimaryWorkspaceRoot();
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Attach Folder to URDT-PD Chat",
    defaultUri: root ? vscode.Uri.file(root) : undefined,
  });
  if (!picked || picked.length === 0) {
    return null;
  }
  const dir = picked[0].fsPath;
  const files = collectFolderFiles(dir);
  if (files.length === 0) {
    vscode.window.showWarningMessage("URDT-PD: No readable text/code files found in that folder.");
    return null;
  }
  return {
    id: newId(),
    kind: "folder",
    label: `${path.basename(dir)}/ (${files.length} files)`,
    detail: displayPath(dir),
    files,
  };
}

export function activeEditorAttachment(): AttachmentItem | null {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage("URDT-PD: Open a file in the editor first to attach it.");
    return null;
  }
  const doc = editor.document;
  const sel = editor.selection;
  const hasSelection = !sel.isEmpty;
  const raw = hasSelection ? doc.getText(sel) : doc.getText();
  const truncated = raw.length > MAX_FILE_CHARS;
  const name = doc.isUntitled ? "Untitled" : path.basename(doc.fileName);
  const where = hasSelection ? ` L${sel.start.line + 1}-${sel.end.line + 1}` : "";
  const label = doc.isUntitled ? name : displayPath(doc.fileName);
  return {
    id: newId(),
    kind: "active",
    label: `${name}${where}`,
    detail: hasSelection ? `Selection from ${label}` : `Active file ${label}`,
    files: [
      {
        label: `${label}${where}`,
        absPath: doc.isUntitled ? "" : doc.fileName,
        content: truncated ? raw.slice(0, MAX_FILE_CHARS) : raw,
        truncated,
      },
    ],
  };
}

export function formatAttachmentsForPrompt(items: AttachmentItem[]): string {
  if (items.length === 0) {
    return "";
  }
  const blocks: string[] = ["", "--- USER-ATTACHED CONTEXT (read-only reference) ---"];
  for (const item of items) {
    for (const f of item.files) {
      const ext = path.extname(f.label.split(" ")[0]).replace(".", "") || "text";
      blocks.push(
        `[${item.kind.toUpperCase()}: ${f.label}${f.truncated ? " — truncated" : ""}]\n\`\`\`${ext}\n${f.content}\n\`\`\``
      );
    }
  }
  return blocks.join("\n\n");
}
