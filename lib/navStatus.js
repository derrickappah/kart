'use client';

import { useSyncExternalStore } from 'react';

const listeners = new Set();
let pendingCount = 0;
let showSpinner = false;
let showTimer = null;
let safetyTimer = null;
let lastTabWakeAt = 0;

function emit() {
    listeners.forEach((l) => l());
}

function clearTimers() {
    if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
    }
    if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
    }
}

export function incrementPendingNav() {
    pendingCount += 1;
    if (pendingCount === 1 && !showSpinner && !showTimer) {
        // Delay 90ms so instant 0ms cached route transitions never flash a bar
        showTimer = setTimeout(() => {
            showTimer = null;
            if (pendingCount > 0) {
                showSpinner = true;
                emit();
            }
        }, 90);
        // Never leave a stuck bar if a navigation is cancelled externally
        safetyTimer = setTimeout(() => {
            pendingCount = 0;
            showSpinner = false;
            clearTimers();
            emit();
        }, 12000);
    }
}

export function decrementPendingNav() {
    pendingCount = Math.max(0, pendingCount - 1);
    if (pendingCount === 0) {
        clearTimers();
        if (showSpinner) {
            showSpinner = false;
            emit();
        }
    }
}

export function recordTabWake() {
    lastTabWakeAt = Date.now();
}

export function getLastTabWakeAt() {
    return lastTabWakeAt;
}

function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const getSnapshot = () => showSpinner;
const getServerSnapshot = () => false;

export function useIsNavigationPending() {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
