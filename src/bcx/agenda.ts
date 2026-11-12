// Day navigation for the Agenda widget. Their widget only ever shows today
// for free users; when the arrows move off today we draw that day ourselves
// inside the widget (their classes, so it looks the same) from the same free
// data their today view uses, and hand back to their view on "today".

import { onFeature } from "./registry";

type Course = { code?: string; default?: string; color?: string };
type ScheduleEntry = { course: string; start: number; end: number };
type CalEvent = {
	title: string;
	startDate: Date;
	duration?: number;
	isAllDay?: boolean;
	calendarColor?: string;
	location?: string;
};
type Todo = {
	id: string;
	title: string;
	course?: string | number;
	due?: string;
	status?: string;
	duration?: number;
};
type Planned = { plannedAt?: string; duration?: number; title?: string };

export type AgendaItem = {
	title: string;
	courseCode?: string;
	courseColor: string;
	timedEvent: { start: Date; end: Date } | null;
	dueTime: Date | null;
	type: "class" | "google" | "planned" | "due";
	id?: string;
	status?: string;
	location?: string;
	duration?: number;
};

type Ctx = {
	courseData: Record<string, Course>;
	schedule?: Record<number, ScheduleEntry[]>;
	visibleCourseIds: string[];
	overrides: Record<string, Partial<Todo>>;
	planned: Record<string, Planned>;
	events: CalEvent[];
	timeFormat: string;
	loadRange: (start: Date, end: Date) => Promise<unknown>;
	todoCache: () => { todo?: Todo[] } | undefined;
	defaults: Partial<Todo>;
	renderList: (el: HTMLElement, props: ListProps) => { unmount(): void };
};

// Props of their day list component (10.0.0). Off today it lists the day's
// items under `dayLabel`, with no "now" section.
type ListProps = {
	items: AgendaItem[];
	now: Date;
	isToday: boolean;
	dayLabel: string;
	formatTime: (d: Date) => string;
};

const DAY = 86_400_000;
const startOfDay = (d: Date) =>
	new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) =>
	new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayDiff = (a: Date, b: Date) =>
	Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / DAY);
const atMinutes = (d: Date, minutes: number) =>
	new Date(
		d.getFullYear(),
		d.getMonth(),
		d.getDate(),
		Math.floor(minutes / 60),
		minutes % 60,
	);
const plusMinutes = (d: Date, minutes: number) =>
	new Date(d.getTime() + minutes * 60_000);

function courseLabel(course: Course | undefined) {
	return {
		courseCode: course?.code ? course.code : course?.default,
		courseColor: course?.color ? course.color : "gray",
	};
}

export function buildDay(ctx: Ctx, date: Date): AgendaItem[] {
	const items: AgendaItem[] = [];
	const visible = new Set(ctx.visibleCourseIds.map(String));

	for (const entry of ctx.schedule?.[date.getDay()] ?? []) {
		if (!visible.has(String(entry.course))) continue;
		const course = ctx.courseData[entry.course];
		items.push({
			title: course?.code || course?.default || "Class",
			...courseLabel(course),
			timedEvent: {
				start: atMinutes(date, entry.start),
				end: atMinutes(date, entry.end),
			},
			dueTime: null,
			type: "class",
		});
	}

	for (const ev of ctx.events) {
		if (ev.isAllDay || dayDiff(new Date(ev.startDate), date) !== 0) continue;
		const start = new Date(ev.startDate);
		items.push({
			title: ev.title,
			courseCode: "Calendar",
			courseColor: ev.calendarColor || "#4285f4",
			timedEvent: { start, end: plusMinutes(start, ev.duration || 0) },
			dueTime: null,
			type: "google",
			location: ev.location,
		});
	}

	for (const raw of ctx.todoCache()?.todo ?? []) {
		const plan = ctx.planned[raw.id];
		const item = {
			...ctx.defaults,
			...raw,
			...plan,
			...ctx.overrides[raw.id],
		} as Todo;
		if (item.course != null && !visible.has(String(item.course))) continue;
		const label = courseLabel(
			item.course != null ? ctx.courseData[item.course] : undefined,
		);
		if (item.due && dayDiff(new Date(item.due), date) === 0)
			items.push({
				title: item.title,
				...label,
				timedEvent: null,
				dueTime: new Date(item.due),
				type: "due",
				id: item.id,
				status: item.status,
			});
		if (plan?.plannedAt && dayDiff(new Date(plan.plannedAt), date) === 0) {
			const start = new Date(plan.plannedAt);
			const duration = plan.duration || item.duration || 30;
			items.push({
				title: plan.title || item.title,
				...label,
				timedEvent: { start, end: plusMinutes(start, duration) },
				dueTime: null,
				type: "planned",
				duration,
			});
		}
	}

	const when = (i: AgendaItem) =>
		(i.timedEvent?.start ?? i.dueTime ?? new Date("2099-12-31")).getTime();
	return items.sort((a, b) => when(a) - when(b));
}

type Shape = [tag: string, attrs: Record<string, string>];
const ICONS = {
	left: [
		["path", { d: "m12 19-7-7 7-7" }],
		["path", { d: "M19 12H5" }],
	],
	right: [
		["path", { d: "M5 12h14" }],
		["path", { d: "m12 5 7 7-7 7" }],
	],
	calendar: [
		["rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }],
		["path", { d: "M16 2v4M8 2v4M3 10h18" }],
	],
	close: [
		["path", { d: "M18 6 6 18" }],
		["path", { d: "m6 6 12 12" }],
	],
} satisfies Record<string, Shape[]>;

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag: string, attrs: Record<string, string>) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
	return node;
}

function icon(name: keyof typeof ICONS, cls = "") {
	const svg = svgEl("svg", {
		viewBox: "0 0 24 24",
		width: "24",
		height: "24",
		fill: "none",
		stroke: "currentColor",
		"stroke-width": "2",
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"aria-hidden": "true",
	});
	if (cls) svg.setAttribute("class", cls);
	for (const [tag, attrs] of ICONS[name] as Shape[])
		svg.append(svgEl(tag, attrs));
	return svg;
}

function el(tag: string, cls: string, ...children: (Node | string)[]) {
	const node = document.createElement(tag);
	node.className = cls;
	node.append(...children);
	return node;
}

// Their widget's classes (10.0.0), so our day looks like their today: the
// widget body, its header row, and their Button's subtle icon-sm and ghost sm
// variants.
const BODY =
	"flex h-full min-h-0 flex-col gap-3 px-4 pt-3 pb-4 text-theme-0 bg-theme-0";
const HEADER = "flex h-8 shrink-0 items-center gap-2 -mr-2";
const TITLE =
	"min-w-0 flex-1 truncate text-sm leading-5 font-extrabold tracking-[-0.02em] text-theme-0";
const BUTTON =
	"bc-btn bc-hover-transition disabled:pointer-events-none [&_svg]:pointer-events-none shrink-0 [&_svg]:shrink-0";
const HOVER =
	"hover:bg-[color-mix(in_oklab,var(--bctext-0,currentColor)_8%,transparent)] active:translate-y-px";
const ICON_BUTTON = `${BUTTON} text-theme-1 ${HOVER} hover:text-theme-0 size-8 rounded-[10px] [&_svg:not([class*='size-'])]:size-4`;
const LABEL_BUTTON = `${BUTTON} ${HOVER} h-8 rounded-[10px] gap-1.5 text-[13px] has-[>svg]:px-2.5 [&_svg:not([class*='size-'])]:size-[15px] min-w-[72px] px-2 font-medium text-theme-0`;
const SKELETON = "bc-shimmer rounded-md bg-current/[0.07] text-theme-0";
const ROW =
	"grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3 rounded-lg px-3 py-1";

function relativeLabel(date: Date) {
	const d = dayDiff(date, new Date());
	if (d === 0) return "Today";
	if (d === 1) return "Tomorrow";
	if (d === -1) return "Yesterday";
	return d > 0 ? `In ${d} days` : `${-d} days ago`;
}

// date-fns patterns their widget formats with: "HH:mm" or "h:mm a".
function timeFormatter(pattern: string) {
	const h24 = pattern.startsWith("HH");
	return (d: Date) => {
		const m = String(d.getMinutes()).padStart(2, "0");
		if (h24) return `${String(d.getHours()).padStart(2, "0")}:${m}`;
		const h = d.getHours() % 12 || 12;
		return `${h}:${m} ${d.getHours() < 12 ? "AM" : "PM"}`;
	};
}

let ctx: Ctx | null = null;
let root: HTMLElement | null = null;
let view: {
	el: HTMLElement;
	date: Date;
	list: { unmount(): void } | null;
	timer: number;
	seq: number;
} | null = null;

function closeView() {
	if (!view) return;
	view.list?.unmount();
	clearInterval(view.timer);
	view.el.remove();
	view = null;
}

function showDay(date: Date) {
	if (!ctx || !root) return;
	if (dayDiff(date, new Date()) === 0) return closeView();
	if (!view) {
		root.style.position = "relative";
		const el = document.createElement("div");
		el.className = BODY;
		el.style.cssText = "position:absolute;inset:0;z-index:5";
		root.append(el);
		const v = { el, date, list: null, timer: 0, seq: 0 };
		// Closing their widget detaches ours with it; stop and drop the list.
		v.timer = window.setInterval(() => {
			if (!el.isConnected && view === v) closeView();
		}, 1000);
		view = v;
	}
	view.date = startOfDay(date);
	render(view.date);
}

function iconButton(
	label: string,
	name: keyof typeof ICONS,
	onClick: () => void,
) {
	const b = el("button", ICON_BUTTON, icon(name));
	b.setAttribute("type", "button");
	b.setAttribute("aria-label", label);
	b.addEventListener("click", onClick);
	return b;
}

function loading() {
	const block = (cls: string, width?: string) => {
		const d = el("div", `${SKELETON} ${cls}`);
		if (width) d.style.width = width;
		return d;
	};
	const box = el(
		"div",
		"flex min-h-0 flex-1 flex-col gap-1 overflow-hidden",
		block("my-[2.5px] h-[11px] w-24"),
		el(
			"div",
			"flex flex-col",
			...[70, 58, 46, 34].map((w) =>
				el("div", ROW, block("my-0.5 h-4 w-14"), block("my-0.5 h-4", `${w}%`)),
			),
		),
	);
	box.setAttribute("role", "status");
	box.setAttribute("aria-label", "Loading your agenda");
	return box;
}

function empty() {
	return el(
		"div",
		"flex flex-col items-center rounded-lg border border-dashed text-center justify-center px-3 py-3 border-theme min-h-0 flex-1",
		el(
			"p",
			"font-extrabold tracking-[-0.02em] text-sm text-theme-0",
			"Nothing scheduled",
		),
		el(
			"p",
			"mx-auto text-pretty max-w-[38ch] text-sm mt-1.5 text-theme-1",
			"Classes and tasks for this day show up here.",
		),
	);
}

async function render(date: Date) {
	if (!view || !ctx) return;
	const v = view;
	const seq = ++v.seq;
	v.list?.unmount();
	v.list = null;

	const label = relativeLabel(date);
	const jump = el("button", LABEL_BUTTON, label);
	jump.setAttribute("type", "button");
	jump.setAttribute("aria-label", `${label}, jump to today`);
	jump.addEventListener("click", closeView);

	const header = el(
		"div",
		HEADER,
		el("h2", TITLE, "Agenda"),
		iconButton("Previous day", "left", () => showDay(addDays(v.date, -1))),
		jump,
		iconButton("Next day", "right", () => showDay(addDays(v.date, 1))),
		// Ours covers their header, close button included; press theirs.
		iconButton("Close Agenda", "close", () =>
			root
				?.querySelector<HTMLElement>('button[aria-label="Close Agenda"]')
				?.click(),
		),
	);
	// Their widget frame drags by this attribute, so ours drags it too.
	header.dataset.widgetDragHandle = "true";
	const body = el("div", "flex min-h-0 flex-1 flex-col", loading());
	v.el.replaceChildren(header, body);

	try {
		await ctx.loadRange(date, addDays(date, 1));
	} catch (err) {
		console.error("[bcx] agenda: couldn't load", err);
	}
	if (seq !== v.seq || view !== v || !ctx) return;

	const items = buildDay(ctx, date);
	if (!items.length) {
		body.replaceChildren(empty());
		return;
	}
	body.replaceChildren();
	v.list = ctx.renderList(body, {
		items,
		now: new Date(),
		isToday: false,
		dayLabel: date.toLocaleDateString("en-US", {
			weekday: "long",
			month: "long",
			day: "numeric",
		}),
		formatTime: timeFormatter(ctx.timeFormat),
	});
}

onFeature<{ feature: string; ctx: Ctx }>("agenda_context", (d) => {
	ctx = d.ctx;
});

onFeature<{ feature: string; el: HTMLElement }>("agenda_root", (d) => {
	if (d.el === root) return;
	// A fresh widget instance starts on today, like theirs.
	closeView();
	root = d.el;
});

onFeature<{ feature: string; target: Date }>("agenda_date_change", (d) => {
	showDay(new Date(d.target));
});

// Their remote hub was the only way to open the Agenda; give it a button in
// the dashboard To-Do List header, next to the title.
function addLauncher() {
	const shadow = document.querySelector("bettercampus-todo-list")?.shadowRoot;
	if (!shadow || shadow.querySelector("[data-bcx-agenda]")) return;
	const title = [...shadow.querySelectorAll("p")].find(
		(p) => p.textContent === "To-Do List",
	);
	if (!title?.parentElement) return;
	const button = el(
		"button",
		"p-1 hover:bg-theme-1 rounded transition-colors cursor-pointer text-theme-1 hover:text-theme-0",
		icon("calendar", "h-4 w-4"),
	);
	button.dataset.bcxAgenda = "";
	button.title = "Agenda";
	button.setAttribute("aria-label", "Open agenda");
	button.addEventListener("click", () =>
		window.dispatchEvent(
			new CustomEvent("bettercanvas:openWidget", {
				detail: { widgetType: "agenda" },
			}),
		),
	);
	title.parentElement.append(button);
}

if (window === window.top) {
	let tries = 0;
	const findList = setInterval(() => {
		const shadow = document.querySelector("bettercampus-todo-list")?.shadowRoot;
		if (!shadow && ++tries < 60) return;
		clearInterval(findList);
		if (!shadow) return;
		// Their React re-renders can drop our node; put it back when it does.
		new MutationObserver(addLauncher).observe(shadow, {
			childList: true,
			subtree: true,
		});
		addLauncher();
	}, 1000);
}
