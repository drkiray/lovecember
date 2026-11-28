import { database } from './config.mjs';
import { createCalendarClient, isAccessKey, isPin } from './api.mjs';

const get = (id) => document.getElementById(id);
const splash = get('splash');
const calendar = get('calendar-screen');
const days = get('days');
const notice = get('notice');
const connect = get('connect');
const soundtrack = get('soundtrack');
const musicToggles = document.querySelectorAll('.music-toggle');
const sheet = get('sheet');
const sheetDate = get('sheet-date');
const sheetTitle = get('sheet-title');
const sheetCopy = get('sheet-copy');
const sheetError = get('sheet-error');
const giftCard = get('gift-card');
const giftOutput = get('revealed-gift');
const removeGift = get('remove-gift');
const accessForm = get('access-form');
const legacyAccess = get('legacy-access');
const legacyInput = get('access-key');
const pinInput = get('access-pin');
const confirmAccess = get('confirm-access');
const confirmInput = get('confirm-pin');
const accessSubmit = get('access-submit');
const giftForm = get('gift-form');
const giftInput = get('gift');
const done = get('sheet-done');
const retry = get('sheet-retry');

const client = createCalendarClient(database);
const storageKey = 'lovecember-pin';
const legacyStorageKey = 'lovecember-access';
const descriptions = { empty: 'пусто', sealed: 'подарок запечатан', opened: 'подарок открыт' };
const weekdayNames = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

let accessPin = readStoredValue(storageKey, isPin);
let accessMode;
let entries = new Map();
let pending = false;
let refreshSequence = 0;
let selectedDay;
let returnFocus;
let retryAction;
let removeAction;

function readStoredValue(key, validate) {
  try {
    const value = sessionStorage.getItem(key);
    return validate(value) ? value : '';
  } catch {
    return '';
  }
}

function rememberPin(value) {
  accessPin = value;
  try {
    if (value) {
      sessionStorage.setItem(storageKey, value);
      sessionStorage.removeItem(legacyStorageKey);
    } else sessionStorage.removeItem(storageKey);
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
  connect.textContent = accessPin ? 'Выйти' : 'Войти';
}

function showSheet({ title, date, copy, gift, form, canFinish, onRetry, onRemove }) {
  display(sheetDate, date);
  sheetTitle.textContent = title;
  display(sheetCopy, copy);
  display(giftOutput, gift);
  giftCard.hidden = !gift;
  removeGift.hidden = !onRemove;
  display(sheetError);
  accessForm.hidden = form !== 'access';
  giftForm.hidden = form !== 'gift';
  done.hidden = !canFinish;
  retry.hidden = !onRetry;
  retryAction = onRetry;
  removeAction = onRemove;
  if (!sheet.open) sheet.showModal();
  sheetTitle.focus({ preventScroll: true });
}

function openAccess(trigger = connect) {
  returnFocus = trigger;
  return withRequest(loadAccess);
}

function clearAccessForm() {
  legacyInput.value = '';
  pinInput.value = '';
  confirmInput.value = '';
}

async function loadAccess() {
  clearAccessForm();
  showSheet({ title: 'Проверяем доступ…' });
  try {
    const { mode } = await client.accessStatus();
    if (!['setup', 'migrate', 'login'].includes(mode)) throw new Error('Unknown calendar access mode');

    accessMode = mode;
    const creating = mode !== 'login';
    const migrating = mode === 'migrate';
    legacyAccess.hidden = !migrating;
    legacyInput.required = migrating;
    if (migrating) legacyInput.value = readStoredValue(legacyStorageKey, isAccessKey);
    confirmAccess.hidden = !creating;
    confirmInput.required = creating;
    accessSubmit.textContent = creating ? 'Сохранить ПИН-код' : 'Войти';
    showSheet({
      title: creating ? 'Задайте общий ПИН-код' : 'Только для двоих',
      copy: migrating ? 'Введите прежний ключ и придумайте ПИН-код из четырёх цифр.'
        : creating ? 'Придумайте ПИН-код из четырёх цифр для вас двоих.'
          : 'Введите общий ПИН-код, чтобы увидеть календарь.',
      form: 'access',
    });
  } catch {
    showSheet({
      title: 'Календарь недоступен',
      copy: 'Проверьте связь и попробуйте ещё раз.',
      onRetry: () => withRequest(loadAccess),
    });
  }
}

function selectDay(day, button) {
  if (!accessPin) return openAccess(button);
  if (pending) return;
  returnFocus = button;
  showSheet({ title: 'Проверяем подарок…', date: `${day} декабря` });
  withRequest(async () => {
    try {
      applyEntries(await client.list(accessPin));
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
  if (entry?.status === 'opened') return showGift(entry, true);
  if (entry?.status === 'sealed') return unwrap(day, entry.gift_id);
  giftInput.value = '';
  showSheet({
    title: 'Что в подарке?',
    date: `${day} декабря`,
    copy: 'Оставьте сюрприз одной строкой.',
    form: 'gift',
  });
}

function showGift(entry, canRemove = false) {
  showSheet({
    title: 'Подарок открыт',
    date: `${entry.day} декабря`,
    gift: entry.gift,
    canFinish: true,
    onRemove: canRemove && entry.gift_id ? () => deleteGift(entry) : undefined,
  });
  giftCard.classList.remove('unwrapped');
  requestAnimationFrame(() => giftCard.classList.add('unwrapped'));
}

function deleteGift({ day, gift_id: giftId }) {
  if (pending || !window.confirm(`Удалить подарок на ${day} декабря?`)) return;
  display(sheetError);
  withRequest(async () => {
    try {
      await client.remove(accessPin, day, giftId);
      entries.delete(day);
      updateCalendar();
      showDay(day);
    } catch (error) {
      if (error.code === 'PT401') return loseAccess();
      if (error.code === 'PT409') {
        removeGift.hidden = true;
        display(sheetError, 'Подарок уже изменился. Закройте окно и откройте эту дату снова.');
        return;
      }
      display(sheetError, 'Подарок не удалось удалить. Попробуйте ещё раз.');
    }
  });
}

function applyEntries(result) {
  entries = new Map(result.map((entry) => [entry.day, entry]));
  display(notice);
  updateCalendar();
}

function loseAccess() {
  refreshSequence++;
  rememberPin('');
  entries.clear();
  display(giftOutput);
  updateCalendar();
  display(notice, 'Войдите по общему ПИН-коду, чтобы увидеть подарки.');
  if (sheet.open) return pending ? loadAccess() : openAccess(returnFocus);
}

async function refresh() {
  if (!client || !accessPin || calendar.hidden || pending || document.hidden) return;
  const sequence = ++refreshSequence;
  try {
    const result = await client.list(accessPin);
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
  const disabled = [get('close-sheet'), done, removeGift, ...sheet.querySelectorAll('button[type="submit"]')];
  for (const item of disabled) item.disabled = true;
  try {
    await task();
  } finally {
    pending = false;
    sheet.removeAttribute('aria-busy');
    for (const item of disabled) item.disabled = false;
  }
}

async function unwrap(day, giftId) {
  showSheet({ title: 'Развязываем ленту…', date: `${day} декабря` });
  try {
    const entry = await client.open(accessPin, day, giftId);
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
    if (error.code === 'PT409') {
      showSheet({
        title: 'Подарок изменился',
        date: `${day} декабря`,
        copy: 'Вернитесь к календарю и откройте эту дату снова.',
        canFinish: true,
      });
      setTimeout(refresh, 0);
      return;
    }
    showSheet({
      title: 'Подарок пока закрыт',
      date: `${day} декабря`,
      copy: 'Проверьте связь и попробуйте ещё раз.',
      onRetry: () => withRequest(() => unwrap(day, giftId)),
    });
  }
}

accessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const creating = accessMode !== 'login';
  const previousKey = accessMode === 'migrate' ? legacyInput.value.trim() : undefined;
  const pin = pinInput.value;
  if (!isPin(pin)) {
    display(sheetError, 'В ПИН-коде должно быть четыре цифры.');
    return;
  }
  if (creating && pin !== confirmInput.value) {
    display(sheetError, 'ПИН-коды не совпадают.');
    return;
  }
  if (accessMode === 'migrate' && !isAccessKey(previousKey)) {
    display(sheetError, 'Проверьте прежний ключ. В нём 64 символа.');
    return;
  }
  display(sheetError);
  withRequest(async () => {
    try {
      const result = creating ? await client.setPin(pin, previousKey) : await client.list(pin);
      rememberPin(pin);
      clearAccessForm();
      applyEntries(result);
      sheet.close();
    } catch (error) {
      if (creating && error.code === 'PT409') {
        await loadAccess();
        if (accessMode === 'login') display(sheetError, 'ПИН-код уже задан. Введите его, чтобы войти.');
        return;
      }
      const denied = accessMode === 'migrate' ? 'Прежний ключ не подошёл.' : 'Этот ПИН-код не подошёл.';
      display(sheetError, error.code === 'PT401' ? denied : 'Календарь недоступен. Попробуйте ещё раз.');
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
      const entry = await client.seal(accessPin, day, gift);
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

function updateMusicToggles() {
  const playing = !soundtrack.paused && !soundtrack.error;
  for (const toggle of musicToggles) toggle.setAttribute('aria-pressed', String(playing));
}

function playMusic() {
  soundtrack.play().catch(updateMusicToggles);
}

for (const event of ['play', 'pause', 'ended', 'error']) {
  soundtrack.addEventListener(event, updateMusicToggles);
}
for (const toggle of musicToggles) {
  toggle.addEventListener('click', () => {
    if (soundtrack.paused) playMusic();
    else soundtrack.pause();
  });
}

get('enter').addEventListener('click', () => {
  playMusic();
  splash.hidden = true;
  calendar.hidden = false;
  get('month-title').focus({ preventScroll: true });
  if (!client) {
    display(notice, 'Связь с календарём появится после настройки сервера.');
    return;
  }
  if (accessPin) refresh();
  else openAccess();
});

connect.addEventListener('click', () => {
  if (pending) return;
  if (accessPin) loseAccess();
  else openAccess();
});

get('close-sheet').addEventListener('click', () => sheet.close());
done.addEventListener('click', () => sheet.close());
retry.addEventListener('click', () => retryAction?.());
removeGift.addEventListener('click', () => removeAction?.());
sheet.addEventListener('cancel', (event) => {
  if (pending) event.preventDefault();
});
sheet.addEventListener('close', () => {
  clearAccessForm();
  giftInput.value = '';
  display(giftOutput);
  giftCard.hidden = true;
  removeAction = undefined;
  returnFocus?.focus({ preventScroll: true });
});

document.addEventListener('visibilitychange', refresh);
window.addEventListener('focus', refresh);
window.addEventListener('online', refresh);
setInterval(refresh, 15000);
makeCalendar();
