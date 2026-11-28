import { database } from './config.mjs';
import { createCalendarClient, isAccessKey } from './api.mjs';

const get = (id) => document.getElementById(id);
const splash = get('splash');
const calendar = get('calendar-screen');
const days = get('days');
const notice = get('notice');
const connect = get('connect');
const sheet = get('sheet');
const sheetDate = get('sheet-date');
const sheetTitle = get('sheet-title');
const sheetCopy = get('sheet-copy');
const sheetError = get('sheet-error');
const giftOutput = get('revealed-gift');
const accessForm = get('access-form');
const accessInput = get('access-key');
const giftForm = get('gift-form');
const giftInput = get('gift');
const done = get('sheet-done');
const retry = get('sheet-retry');

const client = createCalendarClient(database);
const storageKey = 'lovecember-access';
const descriptions = { empty: 'пусто', sealed: 'подарок запечатан', opened: 'подарок открыт' };
const weekdayNames = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

let accessKey = readAccessKey();
let entries = new Map();
let pending = false;
let refreshSequence = 0;
let selectedDay;
let returnFocus;
let retryAction;

function readAccessKey() {
  try {
    const value = sessionStorage.getItem(storageKey);
    return isAccessKey(value) ? value : '';
  } catch {
    return '';
  }
}

function rememberAccessKey(value) {
  accessKey = value;
  try {
    if (value) sessionStorage.setItem(storageKey, value);
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The in-memory session is enough when the browser disables storage.
  }
}

function display(element, value = '') {
  element.textContent = value;
  element.hidden = !value;
}

function makeCalendar() {
  // December 1, 2026 is a Tuesday. Each button stays mounted while the data refreshes.
  days.append(Object.assign(document.createElement('span'), { className: 'day-spacer' }));
  for (let day = 1; day <= 31; day++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'day';
    button.dataset.day = day;
    const number = document.createElement('span');
    number.className = 'day-number';
    number.textContent = day;
    const mark = document.createElement('span');
    mark.className = 'day-mark';
    mark.setAttribute('aria-hidden', 'true');
    button.append(number, mark);
    button.addEventListener('click', () => selectDay(day, button));
    days.append(button);
  }
  updateCalendar();
}

function updateCalendar() {
  const today = new Date();
  const isDecember = today.getFullYear() === 2026 && today.getMonth() === 11;
  for (const button of days.querySelectorAll('button')) {
    const day = Number(button.dataset.day);
    const status = entries.get(day)?.status ?? 'empty';
    button.dataset.status = status;
    button.lastChild.textContent = status === 'sealed' ? '✦' : status === 'opened' ? '♥' : '';
    button.disabled = !client;
    button.setAttribute('aria-label', `${day} декабря, ${weekdayNames[day % 7]}, ${descriptions[status]}`);
    if (isDecember && today.getDate() === day) button.setAttribute('aria-current', 'date');
    else button.removeAttribute('aria-current');
  }
  connect.hidden = !client;
  connect.textContent = accessKey ? 'Выйти' : 'Войти';
}

function showSheet({ title, date, copy, gift, form, canFinish, onRetry }) {
  display(sheetDate, date);
  sheetTitle.textContent = title;
  display(sheetCopy, copy);
  display(giftOutput, gift);
  display(sheetError);
  accessForm.hidden = form !== 'access';
  giftForm.hidden = form !== 'gift';
  done.hidden = !canFinish;
  retry.hidden = !onRetry;
  retryAction = onRetry;
  if (!sheet.open) sheet.showModal();
  sheetTitle.focus({ preventScroll: true });
}

function openAccess(trigger = connect) {
  returnFocus = trigger;
  accessInput.value = '';
  showSheet({
    title: 'Только для двоих',
    copy: 'Введите общий ключ, чтобы увидеть календарь.',
    form: 'access',
  });
}

function selectDay(day, button) {
  if (!accessKey) return openAccess(button);
  if (pending) return;
  returnFocus = button;
  showSheet({ title: 'Проверяем подарок…', date: `${day} декабря` });
  withRequest(async () => {
    try {
      applyEntries(await client.list(accessKey));
      await showDay(day);
    } catch (error) {
      if (error.code === 'PT401') return loseAccess();
      showSheet({
        title: 'Календарь недоступен',
        copy: 'Проверьте связь и попробуйте ещё раз.',
        onRetry: () => selectDay(day, button),
      });
    }
  });
}

function showDay(day) {
  selectedDay = day;
  const entry = entries.get(day);
  if (entry?.status === 'opened') return showGift(entry);
  if (entry?.status === 'sealed') return unwrap(day);
  giftInput.value = '';
  showSheet({
    title: 'Что в подарке?',
    date: `${day} декабря`,
    copy: 'Оставьте сюрприз одной строкой.',
    form: 'gift',
  });
}

function showGift(entry) {
  showSheet({ title: 'Подарок открыт', date: `${entry.day} декабря`, gift: entry.gift, canFinish: true });
  giftOutput.classList.remove('unwrapped');
  requestAnimationFrame(() => giftOutput.classList.add('unwrapped'));
}

function applyEntries(result) {
  entries = new Map(result.map((entry) => [entry.day, entry]));
  display(notice);
  updateCalendar();
}

function loseAccess() {
  refreshSequence++;
  rememberAccessKey('');
  entries.clear();
  display(giftOutput);
  updateCalendar();
  if (sheet.open) openAccess(returnFocus);
  display(notice, 'Войдите по общему ключу, чтобы увидеть подарки.');
}

async function refresh() {
  if (!client || !accessKey || calendar.hidden || pending || document.hidden) return;
  const sequence = ++refreshSequence;
  try {
    const result = await client.list(accessKey);
    if (sequence === refreshSequence) applyEntries(result);
  } catch (error) {
    if (sequence !== refreshSequence) return;
    if (error.code === 'PT401') loseAccess();
    else display(notice, 'Связь с календарём пропала. Подключаемся снова…');
  }
}

async function withRequest(task) {
  if (pending) return;
  pending = true;
  refreshSequence++;
  sheet.setAttribute('aria-busy', 'true');
  const disabled = [get('close-sheet'), ...sheet.querySelectorAll('button[type="submit"]')];
  for (const item of disabled) item.disabled = true;
  try {
    await task();
  } finally {
    pending = false;
    sheet.removeAttribute('aria-busy');
    for (const item of disabled) item.disabled = false;
  }
}

async function unwrap(day) {
  showSheet({ title: 'Развязываем ленту…', date: `${day} декабря` });
  try {
    const entry = await client.open(accessKey, day);
    entries.set(day, entry);
    updateCalendar();
    showGift(entry);
  } catch (error) {
    if (error.code === 'PT401') return loseAccess();
    if (error.code === 'PT404') {
      entries.delete(day);
      updateCalendar();
      return showDay(day);
    }
    showSheet({
      title: 'Подарок пока закрыт',
      date: `${day} декабря`,
      copy: 'Проверьте связь и попробуйте ещё раз.',
      onRetry: () => withRequest(() => unwrap(day)),
    });
  }
}

accessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const key = accessInput.value.trim();
  if (!isAccessKey(key)) {
    display(sheetError, 'Проверьте ключ — в нём 64 символа.');
    return;
  }
  display(sheetError);
  withRequest(async () => {
    try {
      const result = await client.list(key);
      rememberAccessKey(key);
      accessInput.value = '';
      applyEntries(result);
      sheet.close();
    } catch (error) {
      display(sheetError, error.code === 'PT401' ? 'Этот ключ не подошёл.' : 'Календарь недоступен. Попробуйте ещё раз.');
    }
  });
});

giftForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const gift = giftInput.value.trim();
  if (!gift) {
    display(sheetError, 'Введите подарок.');
    return;
  }
  const day = selectedDay;
  display(sheetError);
  withRequest(async () => {
    try {
      const entry = await client.seal(accessKey, day, gift);
      entries.set(day, entry);
      giftInput.value = '';
      updateCalendar();
      sheet.close();
      display(notice, `Подарок на ${day} декабря запечатан.`);
    } catch (error) {
      if (error.code === 'PT401') return loseAccess();
      if (error.code === 'PT409') {
        sheet.close();
        display(notice, `На ${day} декабря уже есть подарок.`);
        setTimeout(refresh, 0);
        return;
      }
      display(sheetError, 'Подарок не удалось запечатать. Попробуйте ещё раз.');
    }
  });
});

get('enter').addEventListener('click', () => {
  splash.hidden = true;
  calendar.hidden = false;
  get('month-title').focus({ preventScroll: true });
  if (!client) {
    display(notice, 'Связь с календарём появится после настройки сервера.');
    return;
  }
  if (accessKey) refresh();
  else openAccess();
});

connect.addEventListener('click', () => {
  if (pending) return;
  if (accessKey) loseAccess();
  else openAccess();
});

get('close-sheet').addEventListener('click', () => sheet.close());
done.addEventListener('click', () => sheet.close());
retry.addEventListener('click', () => retryAction?.());
sheet.addEventListener('cancel', (event) => {
  if (pending) event.preventDefault();
});
sheet.addEventListener('close', () => {
  accessInput.value = '';
  giftInput.value = '';
  display(giftOutput);
  returnFocus?.focus({ preventScroll: true });
});

document.addEventListener('visibilitychange', refresh);
window.addEventListener('focus', refresh);
window.addEventListener('online', refresh);
setInterval(refresh, 15000);
makeCalendar();
