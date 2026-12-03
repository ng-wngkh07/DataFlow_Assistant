export interface ScrollOffsetRecord {
	elementIndex: number;
	scrollTop: number;
	scrollLeft: number;
}

export interface CapturedUiSnapshot {
	topLeftNode: HTMLElement;
	bottomRightNode: HTMLElement;
	scrollOffsets: ScrollOffsetRecord[];
}

function syncClonedVisualState(
	sourceShell: HTMLElement,
	cloneRoot: HTMLElement,
): ScrollOffsetRecord[] {
	const srcAll = Array.from(sourceShell.querySelectorAll("*"));
	const dstAll = Array.from(cloneRoot.querySelectorAll("*"));
	const scrollOffsets: ScrollOffsetRecord[] = [];

	// Freeze Canvas bitmaps first (including WebGLRenderer with preserveDrawingBuffer: true)
	const srcCanvases = Array.from(sourceShell.querySelectorAll("canvas"));
	const dstCanvases = Array.from(cloneRoot.querySelectorAll("canvas"));
	for (let i = 0; i < srcCanvases.length; i += 1) {
		const srcCanvas = srcCanvases[i];
		const dstCanvas = dstCanvases[i];
		if (!srcCanvas || !dstCanvas) continue;
		try {
			const dataUrl = srcCanvas.toDataURL("image/png");
			const img = document.createElement("img");
			img.src = dataUrl;
			img.alt = "";
			img.className = dstCanvas.className;
			img.style.cssText = dstCanvas.style.cssText;
			if (!img.style.width) img.style.width = `${srcCanvas.clientWidth}px`;
			if (!img.style.height) img.style.height = `${srcCanvas.clientHeight}px`;
			img.style.display = "block";
			dstCanvas.replaceWith(img);
		} catch {
			// Ignore tainted canvas gracefully
		}
	}

	const count = Math.min(srcAll.length, dstAll.length);
	for (let i = 0; i < count; i += 1) {
		const src = srcAll[i];
		const dst = dstAll[i];
		if (!src || !dst) continue;

		if (src.scrollTop > 0 || src.scrollLeft > 0) {
			scrollOffsets.push({
				elementIndex: i,
				scrollTop: src.scrollTop,
				scrollLeft: src.scrollLeft,
			});
		}

		if (src instanceof HTMLInputElement && dst instanceof HTMLInputElement) {
			if (src.type === "checkbox" || src.type === "radio") {
				dst.checked = src.checked;
				if (src.checked) dst.setAttribute("checked", "");
				else dst.removeAttribute("checked");
			} else {
				dst.value = src.value;
				dst.setAttribute("value", src.value);
			}
		} else if (
			src instanceof HTMLTextAreaElement &&
			dst instanceof HTMLTextAreaElement
		) {
			dst.value = src.value;
			dst.textContent = src.value;
		} else if (
			src instanceof HTMLSelectElement &&
			dst instanceof HTMLSelectElement
		) {
			dst.selectedIndex = src.selectedIndex;
		}
	}

	// Remove testids and interactive attributes inside visual clone
	for (const el of cloneRoot.querySelectorAll("[data-testid]")) {
		el.removeAttribute("data-testid");
	}
	for (const el of cloneRoot.querySelectorAll("[tabindex]")) {
		el.setAttribute("tabindex", "-1");
	}

	return scrollOffsets;
}

/**
 * Synchronously captures the live dark UI shell DOM before flipping data-theme,
 * yielding two independent frozen visual halves ready for diagonal clip-path split.
 */
export function captureDarkUiSnapshot(): CapturedUiSnapshot | null {
	if (typeof document === "undefined") return null;
	const shell = document.querySelector(".kn-app-shell");
	if (!(shell instanceof HTMLElement)) return null;

	const cloneBase = shell.cloneNode(true) as HTMLElement;
	cloneBase.setAttribute("data-theme", "exorcist");
	cloneBase.style.background = "#0b0a14";
	cloneBase.style.color = "#f4f3ff";
	cloneBase.style.pointerEvents = "none";
	cloneBase.removeAttribute("data-testid");

	const scrollOffsets = syncClonedVisualState(shell, cloneBase);
	const secondHalf = cloneBase.cloneNode(true) as HTMLElement;

	return {
		topLeftNode: cloneBase,
		bottomRightNode: secondHalf,
		scrollOffsets,
	};
}

export function applySnapshotScrollOffsets(
	clonedShell: HTMLElement,
	scrollOffsets: ScrollOffsetRecord[],
) {
	if (scrollOffsets.length === 0) return;
	const els = clonedShell.querySelectorAll("*");
	for (const rec of scrollOffsets) {
		const target = els[rec.elementIndex];
		if (!target) continue;
		target.scrollTop = rec.scrollTop;
		target.scrollLeft = rec.scrollLeft;
	}
}
