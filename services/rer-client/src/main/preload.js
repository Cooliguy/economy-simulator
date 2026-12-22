'use strict';
// The only bridge between the app's pages and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
	const listener = (_e, payload) => cb(payload);
	ipcRenderer.on(channel, listener);
	return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('rer', {
	state: () => ipcRenderer.invoke('state'),
	openLog: () => ipcRenderer.invoke('app:openLog'),
	log: (text) => ipcRenderer.invoke('app:log', text),
	setSafeGraphics: (on) => ipcRenderer.invoke('app:safeGraphics', on),
	addSite: (url) => ipcRenderer.invoke('site:add', url),
	removeSite: (origin) => ipcRenderer.invoke('site:remove', origin),
	signedInUser: (origin) => ipcRenderer.invoke('site:user', origin),
	signIn: (origin) => ipcRenderer.invoke('site:signIn', origin),
	signOut: (origin) => ipcRenderer.invoke('site:signOut', origin),
	api: (origin, method, apiPath, body) => ipcRenderer.invoke('site:api', origin, method, apiPath, body),
	texture: (origin, id) => ipcRenderer.invoke('site:texture', origin, id),
	accessory: (origin, id) => ipcRenderer.invoke('site:accessory', origin, id),
	openOnSite: (origin, pagePath) => ipcRenderer.invoke('site:open', origin, pagePath),
	openFile: () => ipcRenderer.invoke('file:open'),
	saveFile: (text, name) => ipcRenderer.invoke('file:save', text, name),
	joinLink: (link) => ipcRenderer.invoke('join:link', link),
	startTest: (place, name) => ipcRenderer.invoke('test:start', place, name),
	stopTest: () => ipcRenderer.invoke('test:stop'),
	updateState: () => ipcRenderer.invoke('update:state'),
	installUpdate: () => ipcRenderer.invoke('update:install'),
	onUpdateStatus: on('update:status'),
	onJoinStatus: on('join:status'),
	onJoinPlay: on('join:play'),
	onJoinError: on('join:error'),
	onTestLog: on('test:log'),
});
