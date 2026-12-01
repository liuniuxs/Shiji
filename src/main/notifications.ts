import { SNOOZE_MS } from '../shared';
import type { Task } from '../shared';

export const scheme = 'shiji-desktop';
export const appUserModelId = 'com.squirrel.Shiji.Shiji';
export type ReminderAction = 'open' | 'complete' | 'snooze';

export function reminderUri(task: Task, action: ReminderAction) {
  return `${scheme}://reminder/${task.id}/${action}?revision=${task.revision}`;
}

export function parseReminderUri(value: string) {
  try {
    const uri = new URL(value);
    const match = /^\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/(open|complete|snooze)$/i.exec(uri.pathname);
    const revision = uri.searchParams.get('revision');
    if (uri.protocol !== `${scheme}:` || uri.hostname !== 'reminder' || !match || !revision || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))) return null;
    return { id: match[1], action: match[2] as ReminderAction, revision: Number(revision) };
  } catch { return null; }
}

function xml(text: string) {
  return Array.from(text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')).map((character) => {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' } as Record<string, string>)[character] ?? character;
  }).join('');
}

export function toastXml(task: Task, title: string, body: string, iconUrl: string) {
  return `<toast activationType="protocol" launch="${xml(reminderUri(task, 'open'))}">
    <visual><binding template="ToastGeneric"><image placement="appLogoOverride" src="${xml(iconUrl)}"/><text>${xml(title)}</text><text>${xml(body)}</text></binding></visual>
    <actions>
      <action content="${task.noteId ? '打开原文' : '查看任务'}" arguments="${xml(reminderUri(task, 'open'))}" activationType="protocol"/>
      <action content="完成" arguments="${xml(reminderUri(task, 'complete'))}" activationType="protocol"/>
      <action content="稍后 ${SNOOZE_MS / 60_000} 分钟" arguments="${xml(reminderUri(task, 'snooze'))}" activationType="protocol"/>
    </actions></toast>`;
}