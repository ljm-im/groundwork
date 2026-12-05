import { type Design } from "../design/v5.ts";
import { parseDesign, serializeDesign } from "../design/model.ts";
import { type Address } from "../design/address.ts";

import { type SelectionPath } from "./selection.ts";

type EditStep = {
    metadata?: Address;
    group?: symbol;
    selectionOnly?: true;
    before?: readonly SelectionPath[];
    after?: readonly SelectionPath[];
};

export class History {
    private edits: EditStep[] = [];
    declare limit: number;
    declare states: string[];
    declare index: number;
    declare saved: string;

    constructor(design: Design, limit = 80) {
        this.limit = limit;
        this.reset(design);
    }
    reset(design: Design): void {
        this.states = [serializeDesign(design)];
        this.edits = [];
        this.index = 0;
        this.saved = this.states[0];
    }
    get dirty(): boolean {
        return this.states[this.index] !== this.saved;
    }
    get canUndo(): boolean {
        return this.index > 0;
    }
    get canRedo(): boolean {
        return this.index + 1 < this.states.length;
    }
    editStep(forward: boolean): EditStep | undefined {
        return this.edits[forward ? this.index : this.index - 1];
    }
    record(design: Design, edit: EditStep = {}): boolean {
        const state = serializeDesign(design);
        if (state === this.states[this.index]) return false;
        const previous = this.edits[this.index - 1];
        if (edit.group !== undefined && previous?.group === edit.group && !this.canRedo) {
            if (state === this.states[this.index - 1]) {
                this.states.pop();
                this.edits.pop();
                this.index--;
            }
            else {
                this.states[this.index] = state;
                previous.after = edit.after;
            }
            return true;
        }
        this.append(state, edit);
        return true;
    }
    recordSelection(before: readonly SelectionPath[], after: readonly SelectionPath[]): void {
        this.append(this.states[this.index], { before, after, selectionOnly: true });
    }
    private append(state: string, edit: EditStep): void {
        this.states.splice(this.index + 1);
        this.edits.splice(this.index, this.edits.length, edit);
        this.states.push(state);
        if (this.states.length > this.limit + 1) {
            this.states.shift();
            this.edits.shift();
        }
        this.index = this.states.length - 1;
    }
    target(forward: boolean): string | null {
        if (forward ? !this.canRedo : !this.canUndo) return null;
        return this.states[this.index + (forward ? 1 : -1)];
    }
    peek(forward: boolean): Design | null {
        const target = this.target(forward);
        return target ? parseDesign(target, true) : null;
    }
    advance(forward: boolean): void {
        if (forward ? this.canRedo : this.canUndo) this.index += forward ? 1 : -1;
    }
    step(forward: boolean): Design | null {
        const restored = this.peek(forward);
        if (restored) this.advance(forward);
        return restored;
    }
}