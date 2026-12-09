<script lang="ts">
	import { page } from '$app/state';
	import {
		createElement,
		dragBox,
		fromPx,
		locateElement,
		moveElement,
		removeElement,
		resolveBox,
		setBox,
		toPx,
		type Box,
		type CreativeElement,
		type DropPosition,
		type Edge,
		type Handle,
		type Length,
		type Size,
	} from '#lib/creative.js';

	type InputEvent = Event & { currentTarget: HTMLInputElement };

	const edges: Edge[] = [-1, 0, 1];
	const handles: Handle[] = edges
		.flatMap((y) => edges.map((x) => ({ x, y })))
		.filter((v) => v.x !== 0 || v.y !== 0);

	let canvas = $state({
		background: '#ffffff',
		height: 250,
		width: 300,
	});
	let elements = $state<CreativeElement[]>([]);
	let selectedId = $state<string | null>(null);
	let drag: {
		box: Box;
		clientX: number;
		clientY: number;
		handle: Handle | null;
		id: string;
		moved: boolean;
		wasSelected: boolean;
	} | null = null;
	let listDragId = $state<string | null>(null);
	let dropTarget = $state<{ id: string | null; position: DropPosition } | null>(null);

	const canvasBox = $derived<Box>({ height: canvas.height, width: canvas.width, x: 0, y: 0 });
	const located = $derived(selectedId ? locateElement(elements, selectedId, canvasBox) : undefined);

	/**
	 * Adds the element into the selected group, or to the top level.
	 */
	function addElement(element: CreativeElement) {
		const parent = located?.element.type === 'group' ? located.element.children : elements;
		parent.push(element);
		selectedId = element.id;
	}

	async function onAddImage(event: InputEvent) {
		const src = await readAsDataUrl(event.currentTarget);
		if (!src) {
			return;
		}
		const element = createElement('image');
		if (element.type === 'image') {
			element.src = src;
		}
		addElement(element);
	}

	async function onReplaceImage(event: InputEvent) {
		const src = await readAsDataUrl(event.currentTarget);
		if (!src || located?.element.type !== 'image') {
			return;
		}
		located.element.src = src;
	}

	function readAsDataUrl(input: HTMLInputElement): Promise<string | undefined> {
		const file = input.files?.[0];
		input.value = '';
		if (!file) {
			return Promise.resolve(undefined);
		}
		return new Promise((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.readAsDataURL(file);
		});
	}

	function removeSelected() {
		if (!selectedId) {
			return;
		}
		removeElement(elements, selectedId);
		selectedId = null;
	}

	/**
	 * Starts moving the element, or resizing it when a handle is given.
	 */
	function startDrag(event: PointerEvent, element: CreativeElement, handle: Handle | null) {
		event.stopPropagation();
		const target = locateElement(elements, element.id, canvasBox);
		if (!target) {
			return;
		}
		drag = {
			box: resolveBox(element, target.parentBox),
			clientX: event.clientX,
			clientY: event.clientY,
			handle,
			id: element.id,
			moved: false,
			wasSelected: selectedId === element.id,
		};
		selectedId = element.id;
	}

	function onDrag(event: PointerEvent) {
		if (!drag) {
			return;
		}
		const target = locateElement(elements, drag.id, canvasBox);
		if (!target) {
			return;
		}
		const dx = event.clientX - drag.clientX;
		const dy = event.clientY - drag.clientY;
		drag.moved ||= dx !== 0 || dy !== 0;
		setBox(target.element, dragBox(drag.box, drag.handle, dx, dy), target.parentBox);
	}

	/**
	 * Clicking the selected element again, not dragging, clears the selection.
	 */
	function endDrag() {
		if (drag?.wasSelected && !drag.moved && !drag.handle) {
			selectedId = null;
		}
		drag = null;
	}

	function handleCursor(handle: Handle) {
		const cursor = `${['n', '', 's'][handle.y + 1]}${['w', '', 'e'][handle.x + 1]}-resize`;
		return cursor;
	}

	function onListItemDragOver(event: DragEvent & { currentTarget: HTMLElement }, element: CreativeElement) {
		event.preventDefault();
		event.stopPropagation();
		const rect = event.currentTarget.getBoundingClientRect();
		const ratio = (event.clientY - rect.top) / rect.height;
		const position = pickDropPosition(ratio, element.type === 'group');
		dropTarget = { id: element.id, position };
	}

	/**
	 * Groups take the middle area as "inside".
	 */
	function pickDropPosition(ratio: number, isGroup: boolean): DropPosition {
		if (!isGroup) {
			return ratio < 0.5 ? 'before' : 'after';
		}
		if (ratio < 0.25) {
			return 'before';
		}
		if (ratio > 0.75) {
			return 'after';
		}
		return 'inside';
	}

	function onListDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		if (listDragId && dropTarget) {
			moveElement(elements, listDragId, dropTarget.id, dropTarget.position);
		}
		endListDrag();
	}

	function endListDrag() {
		listDragId = null;
		dropTarget = null;
	}
</script>

{#snippet canvasElements(items: CreativeElement[], parentSize: Size)}
	{#each items as element (element.id)}
		{@const box = resolveBox(element, parentSize)}
		{#if element.type === 'group'}
			<g class="group" transform="translate({box.x} {box.y})">
				<rect
					class="groupArea"
					width={box.width}
					height={box.height}
					onpointerdown={(event) => startDrag(event, element, null)}
					role="presentation"
				/>
				{@render canvasElements(element.children, box)}
			</g>
		{:else if element.type === 'rect'}
			<rect
				x={box.x}
				y={box.y}
				width={box.width}
				height={box.height}
				fill={element.fillColor}
				stroke={element.strokeColor}
				stroke-width={element.strokeWidth}
				onpointerdown={(event) => startDrag(event, element, null)}
				role="presentation"
			/>
		{:else if element.type === 'image'}
			<image
				href={element.src}
				x={box.x}
				y={box.y}
				width={box.width}
				height={box.height}
				onpointerdown={(event) => startDrag(event, element, null)}
				role="presentation"
			/>
		{:else}
			<foreignObject
				x={box.x}
				y={box.y}
				width={box.width}
				height={box.height}
				onpointerdown={(event) => startDrag(event, element, null)}
				role="presentation"
			>
				<div
					class="text"
					style:color={element.color}
					style:font-size="{element.fontSize}px"
					style:font-style={element.italic ? 'italic' : 'normal'}
					style:font-weight={element.bold ? 'bold' : 'normal'}
				>
					{element.content}
				</div>
			</foreignObject>
		{/if}
	{/each}
{/snippet}

{#snippet selectionFrame(element: CreativeElement, parentBox: Box)}
	{@const box = resolveBox(element, parentBox)}
	<g transform="translate({parentBox.x + box.x} {parentBox.y + box.y})">
		<rect
			class="frameBorder"
			width={box.width}
			height={box.height}
			onpointerdown={(event) => startDrag(event, element, null)}
			role="presentation"
		/>
		<rect class="frameLine" width={box.width} height={box.height} />
		{#each handles as handle (`${handle.x},${handle.y}`)}
			<rect
				class="handle"
				x={((handle.x + 1) / 2) * box.width - 4}
				y={((handle.y + 1) / 2) * box.height - 4}
				width="8"
				height="8"
				style:cursor={handleCursor(handle)}
				onpointerdown={(event) => startDrag(event, element, handle)}
				role="presentation"
			/>
		{/each}
	</g>
{/snippet}

{#snippet elementList(items: CreativeElement[])}
	<ul>
		{#each items as element (element.id)}
			<li>
				<div
					class="listItem"
					class:selected={element.id === selectedId}
					class:dropBefore={dropTarget?.id === element.id && dropTarget.position === 'before'}
					class:dropAfter={dropTarget?.id === element.id && dropTarget.position === 'after'}
					class:dropInside={dropTarget?.id === element.id && dropTarget.position === 'inside'}
					draggable="true"
					role="button"
					tabindex="0"
					onclick={() => (selectedId = element.id)}
					onkeydown={(event) => event.key === 'Enter' && (selectedId = element.id)}
					ondragstart={() => (listDragId = element.id)}
					ondragover={(event) => onListItemDragOver(event, element)}
					ondrop={onListDrop}
					ondragend={endListDrag}
				>
					{element.name}
				</div>
				{#if element.type === 'group' && element.children.length > 0}
					{@render elementList(element.children)}
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet lengthInput(label: string, length: Length, parentPx: number)}
	<label>
		{label}
		<span>
			<input type="number" bind:value={length.value} />
			<select
				bind:value={
					() => length.unit,
					(unit) => Object.assign(length, fromPx(toPx(length, parentPx), unit, parentPx))
				}
			>
				<option>px</option>
				<option>%</option>
			</select>
		</span>
	</label>
{/snippet}

<svelte:window onpointermove={onDrag} onpointerup={endDrag} />

<div class="editor">
	<header class="toolbar">
		<a href="/">Home</a>
		<h1>Creative {page.params.id}</h1>
	</header>

	<aside class="leftPane">
		<section
			class="panel"
			class:dropInside={dropTarget?.id === null}
			ondragover={(event) => {
				event.preventDefault();
				dropTarget = { id: null, position: 'inside' };
			}}
			ondrop={onListDrop}
			role="tree"
			tabindex="-1"
		>
			<h2>Elements</h2>
			<div class="addButtons">
				<button onclick={() => addElement(createElement('group'))}>+ Group</button>
				<button onclick={() => addElement(createElement('rect'))}>+ Rectangle</button>
				<label class="button">
					+ Image
					<input type="file" accept="image/*" hidden onchange={onAddImage} />
				</label>
				<button onclick={() => addElement(createElement('text'))}>+ Text</button>
			</div>
			{@render elementList(elements)}
		</section>
	</aside>

	<main class="canvasPane" onpointerdown={() => (selectedId = null)}>
		<svg
			width={canvas.width}
			height={canvas.height}
			style:background={canvas.background}
			role="presentation"
		>
			{@render canvasElements(elements, canvas)}
			{#if located}
				{#each located.ancestorBoxes as box, index (index)}
					<rect class="ancestorLine" x={box.x} y={box.y} width={box.width} height={box.height} />
				{/each}
				{@render selectionFrame(located.element, located.parentBox)}
			{/if}
		</svg>
	</main>

	<aside class="rightPane">
		<section class="panel">
			{#if located}
				{@const { element, parentBox } = located}
				<h2>Properties</h2>
				<label>Name <input type="text" bind:value={element.name} /></label>
				{@render lengthInput('X', element.x, parentBox.width)}
				{@render lengthInput('Y', element.y, parentBox.height)}
				{@render lengthInput('Width', element.width, parentBox.width)}
				{@render lengthInput('Height', element.height, parentBox.height)}

				{#if element.type === 'rect'}
					<label>Fill <input type="color" bind:value={element.fillColor} /></label>
					<label>Stroke <input type="color" bind:value={element.strokeColor} /></label>
					<label>
						Stroke width <input type="number" min="0" bind:value={element.strokeWidth} />
					</label>
				{:else if element.type === 'image'}
					<label>
						Image <input type="file" accept="image/*" onchange={onReplaceImage} />
					</label>
				{:else if element.type === 'text'}
					<label class="column">
						Content <textarea bind:value={element.content}></textarea>
					</label>
					<label>Color <input type="color" bind:value={element.color} /></label>
					<label>Size <input type="number" min="1" bind:value={element.fontSize} /></label>
					<label>Bold <input type="checkbox" bind:checked={element.bold} /></label>
					<label>Italic <input type="checkbox" bind:checked={element.italic} /></label>
				{/if}

				<button onclick={removeSelected}>Delete</button>
			{:else}
				<h2>Canvas</h2>
				<label>Width <input type="number" min="1" bind:value={canvas.width} /></label>
				<label>Height <input type="number" min="1" bind:value={canvas.height} /></label>
				<label>Background <input type="color" bind:value={canvas.background} /></label>
			{/if}
		</section>
	</aside>
</div>

<style>
	.editor {
		display: grid;
		grid-template-areas:
			'toolbar toolbar toolbar'
			'left canvas right';
		grid-template-columns: 16rem 1fr 16rem;
		grid-template-rows: auto 1fr;
		height: 100vh;
	}

	.toolbar {
		align-items: center;
		border-bottom: 1px solid #ccc;
		display: flex;
		gap: 1rem;
		grid-area: toolbar;
		padding: 0.5rem 1rem;
	}

	.toolbar h1 {
		font-size: 1rem;
		margin: 0;
	}

	.leftPane {
		border-right: 1px solid #ccc;
		grid-area: left;
		overflow: auto;
	}

	.rightPane {
		border-left: 1px solid #ccc;
		grid-area: right;
		overflow: auto;
	}

	.canvasPane {
		background: #eee;
		grid-area: canvas;
		overflow: auto;
		padding: 1rem;
	}

	.panel {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 1rem;
	}

	.panel h2 {
		font-size: 1rem;
		margin: 0;
	}

	.panel label {
		align-items: center;
		display: flex;
		justify-content: space-between;
	}

	.panel label.column {
		align-items: stretch;
		flex-direction: column;
	}

	.panel input[type='number'] {
		width: 5rem;
	}

	.addButtons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.button {
		border: 1px solid #767676;
		border-radius: 2px;
		cursor: pointer;
		padding: 1px 6px;
	}

	ul {
		list-style: none;
		margin: 0;
		padding-left: 1rem;
	}

	.listItem {
		background: none;
		border: none;
		cursor: pointer;
		text-align: left;
		width: 100%;
	}

	.listItem.selected {
		background: #cdf;
	}

	.listItem.dropBefore {
		box-shadow: inset 0 2px #08f;
	}

	.listItem.dropAfter {
		box-shadow: inset 0 -2px #08f;
	}

	.dropInside {
		outline: 2px solid #08f;
		outline-offset: -2px;
	}

	svg {
		box-shadow: 0 0 4px #0004;
		overflow: visible;
		touch-action: none;
	}

	svg :global(:is(rect, image, foreignObject)) {
		cursor: move;
	}

	.frameBorder {
		fill: none;
		pointer-events: stroke;
		stroke: transparent;
		stroke-width: 8;
	}

	.groupArea {
		fill: transparent;
	}

	.group:hover > .groupArea {
		stroke: #08f8;
	}

	.ancestorLine {
		fill: none;
		pointer-events: none;
		stroke: #08f8;
		stroke-dasharray: 2 2;
	}

	.frameLine {
		fill: none;
		pointer-events: none;
		stroke: #08f;
		stroke-dasharray: 4 2;
	}

	svg .handle {
		fill: #fff;
		stroke: #08f;
	}

	.text {
		height: 100%;
		overflow: hidden;
		white-space: pre-wrap;
	}
</style>
