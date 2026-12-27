import { useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { SlidersHorizontal } from "lucide-react";
import { Modal } from "../components/Modal";
import { isNoteImage } from "./document";

export function NoteImageView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { src, width, title, alt } = node.attrs;
  const [editing, setEditing] = useState(false);
  const [size, setSize] = useState(width);
  return (
    <NodeViewWrapper as="figure" contentEditable={false} className="note-photo" data-selected={selected || undefined}
      style={{ width: `${editing ? size : width}%` }}>
      {isNoteImage(src) && <img src={src} alt={alt || ""} data-drag-handle="" />}
      {title && <figcaption>{title}</figcaption>}
      <button type="button" className="photo-adjust" aria-label="图片设置" onClick={() => {
        setSize(width);
        setEditing(true);
      }}><SlidersHorizontal size={17} aria-hidden /></button>
      {editing && <Modal title="图片设置" onClose={() => setEditing(false)}>
        <form className="photo-options" onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          updateAttributes({ width: size, title: String(values.get("caption")).trim(), alt: String(values.get("alt")).trim() });
          setEditing(false);
        }}>
          <label>图片宽度 <output>{size}%</output>
            <input type="range" min={25} max={100} step={1} value={size} aria-label="图片宽度"
              onChange={(event) => setSize(event.currentTarget.valueAsNumber)} />
          </label>
          <label>图注<input name="caption" maxLength={300} defaultValue={title ?? ""} placeholder="在图片下方显示" /></label>
          <label>替代文字<input name="alt" maxLength={300} defaultValue={alt ?? ""} placeholder="给看不到图片的读者" /></label>
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="site-control note-remove" onClick={deleteNode}>移除图片</button>
            <button type="submit" className="workspace-primary">完成</button>
          </div>
        </form>
      </Modal>}
    </NodeViewWrapper>
  );
}
