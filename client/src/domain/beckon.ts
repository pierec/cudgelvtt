// A beckon read against this seat's own board: what it names, what it lights and where following it pans
// ([BECKON-10], [BECKON-10b], [BECKON-10c], [BECKON-11]). No notice text travels on the wire.

import type { Objects } from "./geometry";
import { firstDrawnLine } from "./markup";
import { viewScale } from "./view";
import type { View } from "./view";
import type { BeckonTarget, ObjectKind, Point } from "./wire";

// A beckon's line in the playful notice stream: `own` for the acting seat's confirmation, which cannot be activated
// ([BECKON-9c]); a received one pans to its sent `target` ([BECKON-11]).
export interface BeckonNotice {
  status: "beckon";
  name: string;
  text: string;
  own: boolean;
  target: BeckonTarget;
}

const KIND_NAMES: Record<ObjectKind, string> = { room: "room", hex: "hex", poi: "POI", line: "line", note: "note", image: "image", frame: "frame" };

const ARTICLE = /^the /i;

export function pointTarget(at: Point): BeckonTarget {
  return { x: at.x, y: at.y, w: 0, h: 0 };
}

export function boxCentre(target: BeckonTarget): Point {
  return { x: target.x + target.w / 2, y: target.y + target.h / 2 };
}

// What a beckon lights on this board: the target as sent, or a point at the sent box's centre when its id names no
// object here ([BECKON-10c]).
export function litTarget(target: BeckonTarget, objects: Objects): BeckonTarget {
  if (target.id === undefined || objects.has(target.id)) {
    return target;
  }

  return pointTarget(boxCentre(target));
}

export function beckonSubject(target: BeckonTarget, objects: Objects): string {
  const object = target.id === undefined ? undefined : objects.get(target.id);
  if (!object) {
    return "a spot";
  }

  const label = object.kind === "note" ? "" : firstDrawnLine(object.props.label ?? "");
  if (!label) {
    return `the ${KIND_NAMES[object.kind]}`;
  }

  return ARTICLE.test(label) ? label : `the ${label}`;
}

export function receivedBeckonText(name: string, subject: string): string {
  return `${name} beckons to ${subject}`;
}

export function ownBeckonText(subject: string): string {
  return `You beckon to ${subject}`;
}

// Pans so the centre of the sent box lies at the centre of a canvas `width` by `height`, never touching the zoom.
export function centreViewOn(view: View, target: BeckonTarget, width: number, height: number): void {
  const centre = boxCentre(target);
  const scale = viewScale(view);

  view.x = width / 2 - centre.x * scale;
  view.y = height / 2 - centre.y * scale;
}
