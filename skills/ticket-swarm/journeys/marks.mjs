import { FEATURE } from './demo.mjs';

export const ROW = `.ex-row[data-n="${FEATURE}"]`;
export const OPEN = '.ex-canvas[data-open="true"]';
export const HEAD = '.ex[data-open="true"] .ex-head';
export const BOX = '.ex-box:not([hidden])';
export const AGENT_BOX = '.ag-box:not([hidden])';

export const card = (n) => `.ex-stage[data-n="${FEATURE}"] .ex-card[data-n="${n}"]`;
export const boxOf = (n) => `.ex-box[data-n="${n}"]:not([hidden])`;
export const fold = (part) => `${BOX} details.kit-fold[data-part="${part}"]`;
export const lens = (name) => `${HEAD} .ex-lenses a[title="${name}"]`;
export const primary = (words) => `${HEAD} button.primary:has-text("${words}")`;
export const menu = (title) => `${HEAD} summary[title="${title}"]`;

export const DELEGATE_ON_PHONE = {
  action: 'opens the feature and presses Delegate',
  trigger: `${ROW} .ex-link`,
  go: async ({ tap }) => {
    await tap(`${ROW} .ex-link`);
    await tap(primary('Delegate'));
  },
};

export const MORE = '.ag-head summary[title="More"]';
export const TEAM = '.ag-team';
export const stage = (id) => `${TEAM} .st-seat:is([data-seat="${id}"], [data-seat^="${id}:"])`;
export const agent = (role) => `${TEAM} .st-seat[data-seat$=":${role}"]`;
export const sheet = (id) => `${MORE} + * [data-act="open-${id}"]`;

const editing = async (page) => (await page.locator('[data-act="edit-team"].primary').count()) > 0;

export async function closeBox({ page }) {
  const button = page.locator(`${AGENT_BOX} button[aria-label="Close"]:visible`).first();
  if ((await button.count()) > 0) {
    await button.click();
  }
}

export async function editTeam(hands) {
  await closeBox(hands);
  if (!(await editing(hands.page))) {
    await hands.tap('[data-act="edit-team"]');
  }
}

export async function leaveTeam(hands) {
  await closeBox(hands);
  if (await editing(hands.page)) {
    await hands.page.keyboard.press('Escape');
  }
}
