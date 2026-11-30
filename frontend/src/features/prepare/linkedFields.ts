import type { Box } from "./types";

export function detachPlacement(boxes: Box[], selected: Box, remove: boolean): Box[] {
  const remaining = boxes.filter(box => box.key !== selected.key && box.value_group_id === selected.value_group_id);
  return boxes.filter(box => !remove || box.key !== selected.key).map(box => {
    if (selected.value_group_id && box.value_group_id === selected.value_group_id &&
        (box.key === selected.key || remaining.length === 1)) {
      return { ...box, value_group_id: null };
    }
    return box;
  });
}
