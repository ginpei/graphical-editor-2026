export type Unit = 'px' | '%';

export interface Length {
	unit: Unit;
	value: number;
}

export interface Size {
	height: number;
	width: number;
}

export interface Box extends Size {
	x: number;
	y: number;
}

interface ElementBase {
	height: Length;
	id: string;
	name: string;
	width: Length;
	x: Length;
	y: Length;
}

export interface GroupElement extends ElementBase {
	children: CreativeElement[];
	type: 'group';
}

export interface ImageElement extends ElementBase {
	src: string;
	type: 'image';
}

export interface RectElement extends ElementBase {
	fillColor: string;
	strokeColor: string;
	strokeWidth: number;
	type: 'rect';
}

export interface TextElement extends ElementBase {
	bold: boolean;
	color: string;
	content: string;
	fontSize: number;
	italic: boolean;
	type: 'text';
}

export type CreativeElement = GroupElement | ImageElement | RectElement | TextElement;

export type DropPosition = 'after' | 'before' | 'inside';

export type Edge = -1 | 0 | 1;

/** A resize handle. -1 is left or top, 1 is right or bottom. */
export interface Handle {
	x: Edge;
	y: Edge;
}

export interface LocatedElement {
	/** Boxes of parent groups in canvas coordinates, from the top level. */
	ancestorBoxes: Box[];
	element: CreativeElement;
	/** Parent box in canvas coordinates. */
	parentBox: Box;
}

/**
 * Converts a length to px. `%` is relative to the parent size.
 */
export function toPx(length: Length, parentPx: number): number {
	if (length.unit === '%') {
		return (length.value * parentPx) / 100;
	}
	return length.value;
}

/**
 * Converts a px value to a length in the given unit.
 */
export function fromPx(pxValue: number, unit: Unit, parentPx: number): Length {
	if (unit === '%') {
		const value = parentPx ? Math.round((pxValue / parentPx) * 1000) / 10 : 0;
		const length: Length = { unit, value };
		return length;
	}
	const length: Length = { unit, value: Math.round(pxValue) };
	return length;
}

export function resolveBox(element: CreativeElement, parentSize: Size): Box {
	const box: Box = {
		height: toPx(element.height, parentSize.height),
		width: toPx(element.width, parentSize.width),
		x: toPx(element.x, parentSize.width),
		y: toPx(element.y, parentSize.height),
	};
	return box;
}

/**
 * Sets the element position and size from a px box, keeping each unit.
 */
export function setBox(element: CreativeElement, box: Box, parentSize: Size) {
	element.height = fromPx(box.height, element.height.unit, parentSize.height);
	element.width = fromPx(box.width, element.width.unit, parentSize.width);
	element.x = fromPx(box.x, element.x.unit, parentSize.width);
	element.y = fromPx(box.y, element.y.unit, parentSize.height);
}

/**
 * Moves the box when handle is null, or resizes it by the handle.
 * Size stays 1px or more.
 */
export function dragBox(box: Box, handle: Handle | null, dx: number, dy: number): Box {
	if (!handle) {
		const moved: Box = { ...box, x: box.x + dx, y: box.y + dy };
		return moved;
	}
	const [x, width] = dragEdge(box.x, box.width, handle.x, dx);
	const [y, height] = dragEdge(box.y, box.height, handle.y, dy);
	const resized: Box = { height, width, x, y };
	return resized;
}

function dragEdge(start: number, size: number, edge: Edge, delta: number): [number, number] {
	if (edge < 0) {
		const d = Math.min(delta, size - 1);
		return [start + d, size - d];
	}
	if (edge > 0) {
		return [start, Math.max(1, size + delta)];
	}
	return [start, size];
}

/**
 * Finds an element in the tree, with the box of its parent.
 */
export function locateElement(
	elements: CreativeElement[],
	id: string,
	parentBox: Box,
	ancestorBoxes: Box[] = [],
): LocatedElement | undefined {
	for (const element of elements) {
		if (element.id === id) {
			return { ancestorBoxes, element, parentBox };
		}
		if (element.type !== 'group') {
			continue;
		}
		const box = resolveBox(element, parentBox);
		const groupBox: Box = { ...box, x: parentBox.x + box.x, y: parentBox.y + box.y };
		const found = locateElement(element.children, id, groupBox, [...ancestorBoxes, groupBox]);
		if (found) {
			return found;
		}
	}
	return undefined;
}

/**
 * Returns the array that holds the element.
 */
export function findSiblings(
	elements: CreativeElement[],
	id: string,
): CreativeElement[] | undefined {
	if (elements.some((v) => v.id === id)) {
		return elements;
	}
	for (const element of elements) {
		if (element.type !== 'group') {
			continue;
		}
		const found = findSiblings(element.children, id);
		if (found) {
			return found;
		}
	}
	return undefined;
}

export function findElement(elements: CreativeElement[], id: string) {
	return findSiblings(elements, id)?.find((v) => v.id === id);
}

/**
 * Removes an element from the tree in place.
 */
export function removeElement(elements: CreativeElement[], id: string) {
	const siblings = findSiblings(elements, id);
	if (!siblings) {
		return;
	}
	siblings.splice(
		siblings.findIndex((v) => v.id === id),
		1,
	);
}

/**
 * Moves an element next to or into the target in place.
 * Null target means the end of the top level.
 * Returns false when the move is not possible, like into itself.
 */
export function moveElement(
	elements: CreativeElement[],
	id: string,
	targetId: string | null,
	position: DropPosition,
): boolean {
	const moving = findElement(elements, id);
	if (!moving || id === targetId) {
		return false;
	}
	if (targetId && moving.type === 'group' && findElement(moving.children, targetId)) {
		return false;
	}

	removeElement(elements, id);

	if (targetId === null) {
		elements.push(moving);
		return true;
	}

	const target = findElement(elements, targetId);
	if (position === 'inside' && target?.type === 'group') {
		target.children.push(moving);
		return true;
	}

	const siblings = findSiblings(elements, targetId) ?? elements;
	const index = siblings.findIndex((v) => v.id === targetId);
	siblings.splice(position === 'after' ? index + 1 : index, 0, moving);
	return true;
}

export function createElement(type: CreativeElement['type']): CreativeElement {
	const base: ElementBase = {
		height: { unit: 'px', value: 60 },
		id: crypto.randomUUID(),
		name: type,
		width: { unit: 'px', value: 100 },
		x: { unit: 'px', value: 10 },
		y: { unit: 'px', value: 10 },
	};

	if (type === 'group') {
		const element: GroupElement = {
			...base,
			children: [],
			height: { unit: '%', value: 100 },
			type,
			width: { unit: '%', value: 100 },
			x: { unit: 'px', value: 0 },
			y: { unit: 'px', value: 0 },
		};
		return element;
	}
	if (type === 'image') {
		const element: ImageElement = { ...base, src: '', type };
		return element;
	}
	if (type === 'text') {
		const element: TextElement = {
			...base,
			bold: false,
			color: '#000000',
			content: 'Text',
			fontSize: 16,
			italic: false,
			type,
		};
		return element;
	}
	const element: RectElement = {
		...base,
		fillColor: '#cccccc',
		strokeColor: '#000000',
		strokeWidth: 1,
		type,
	};
	return element;
}
