/**
 * One IconSlot for every dock item.
 * Main and corner containers are children: their world rectangles are
 * derived from the slot presentation, not measured from actors.
 */

import {childWorldRect, cornerWorldRect, worldAnchor, worldEdges} from '../../../engine/index.js';

let nextContent = 1;

export function createContent(kind, key = null) {
    return {
        id: `content-${nextContent++}`,
        kind,
        key,
        slot: null,
        container: null,
    };
}

function release(content) {
    if (!content)
        return;
    content.slot = null;
    content.container = null;
}

export class IconSlot {
    /**
     * @param {ReturnType<import('./scene.js').createScene>} scene
     * @param {{id: string, geometry: object, corner?: object}} spec
     */
    constructor(scene, {id, geometry, corner}) {
        this.scene = scene;
        this.id = id;
        this.kind = 'icon-slot';
        this._removed = false;
        this.mainContent = null;
        this.cornerContent = null;

        this.restWidth = scene.signal(0);
        this.corner = scene.signal({
            visible: false,
            alignX: 'end',
            alignY: 'start',
            scale: corner?.scale ?? 1,
        });

        this.object = scene.createObject({
            id,
            kind: 'icon-slot',
            geometry,
            motion: 'rigid',
            mesh: {controls: [4, 4], subdivisions: 1},
        });

        const presented = this.object.presented;
        this.mainGeometry = scene.derived(() => {
            const parent = presented.get();
            return childWorldRect(parent, {u: 0, v: 0, w: 1, h: 1});
        });
        this.cornerGeometry = scene.derived(() => {
            const parent = presented.get();
            return cornerWorldRect(parent, this.corner.get());
        });
        this.main = scene.createObject({
            id: `${id}/main`,
            kind: 'main-container',
            geometry: this.mainGeometry,
            motion: 'rigid',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        this.cornerObject = scene.createObject({
            id: `${id}/corner`,
            kind: 'corner-container',
            geometry: this.cornerGeometry,
            motion: 'rigid',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
    }

    get worldRect() {
        return this.object.worldRect;
    }

    getWorldRect() {
        this._check();
        return this.scene.getWorldRect(this.object);
    }

    getWorldVertices() {
        this._check();
        return this.scene.getWorldVertices(this.object);
    }

    getWorldEdges() {
        return worldEdges(this.getWorldRect());
    }

    getWorldAnchor(name) {
        return worldAnchor(this.getWorldRect(), name);
    }

    mainWorldRect() {
        this._check();
        return this.scene.getWorldRect(this.main);
    }

    cornerWorldRect() {
        this._check();
        return this.scene.getWorldRect(this.cornerObject);
    }

    cornerSpec() {
        return {...this.corner.get()};
    }

    setRestWidth(width) {
        this._check();
        this.restWidth.set(width);
    }

    setCorner(spec) {
        this._check();
        this.corner.set({...this.corner.get(), ...spec});
    }

    setMainContent(content) {
        this._check();
        if (!content)
            throw new Error('setMainContent requires a content object');
        this._detach(content);
        if (this.mainContent && this.mainContent !== content)
            release(this.mainContent);
        this.mainContent = content;
        content.slot = this;
        content.container = 'main';
        return content;
    }

    setCornerContent(content) {
        this._check();
        if (!content)
            throw new Error('setCornerContent requires a content object');
        this._detach(content);
        if (this.cornerContent && this.cornerContent !== content)
            release(this.cornerContent);
        this.cornerContent = content;
        content.slot = this;
        content.container = 'corner';
        this.setCorner({visible: true});
        return content;
    }

    /** Move the main content into the corner without changing its id. */
    moveMainToCorner() {
        this._check();
        const content = this.mainContent;
        if (!content)
            return null;
        this.mainContent = null;
        content.container = null;
        return this.setCornerContent(content);
    }

    /**
     * Put `source` in the main container. A non-window main content
     * moves to the corner and keeps its id.
     */
    showWindow(source) {
        this._check();
        if (this.mainContent && this.mainContent !== source &&
            this.mainContent.kind !== 'window')
            this.moveMainToCorner();
        this.setMainContent(source);
        if (this.cornerContent)
            this.setCorner({visible: true});
        return source;
    }

    /**
     * Dock the window identified by `key`: the icon moves to the corner
     * and the window takes the slot. The slot owns the content object.
     */
    adoptWindow(key) {
        return this.showWindow(createContent('window', key));
    }

    /** Return a corner icon to main and release the window content. */
    restoreWindow() {
        this._check();
        const icon = this.cornerContent?.kind === 'icon' ? this.cornerContent : null;
        const windowContent = this.mainContent?.kind === 'window' ? this.mainContent : null;
        this.mainContent = null;
        this.cornerContent = null;
        release(windowContent);
        if (icon) {
            icon.container = null;
            this.setMainContent(icon);
        }
        this.setCorner({visible: false, scale: 1});
    }

    remove() {
        if (this._removed)
            return;
        this._removed = true;
        release(this.mainContent);
        release(this.cornerContent);
        this.mainContent = null;
        this.cornerContent = null;
        this.scene.destroy(this.cornerObject);
        this.scene.destroy(this.main);
        this.scene.destroy(this.object);
        this.cornerGeometry.dispose();
        this.mainGeometry.dispose();
        this.corner.dispose();
        this.restWidth.dispose();
    }

    _detach(content) {
        if (content.slot && content.slot !== this)
            content.slot._releaseContent(content);
        if (this.mainContent === content)
            this.mainContent = null;
        if (this.cornerContent === content)
            this.cornerContent = null;
    }

    _releaseContent(content) {
        if (this.mainContent === content)
            this.mainContent = null;
        if (this.cornerContent === content)
            this.cornerContent = null;
        release(content);
    }

    _check() {
        if (this._removed)
            throw new Error(`slot ${this.id} was removed`);
    }
}
