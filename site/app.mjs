import { database } from './config.mjs?v=20261204-1';
import { createCalendarClient, isPassword } from './api.mjs?v=20261204-1';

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
const pinInput = get('access-pin');
const accessSubmit = get('access-submit');
const giftForm = get('gift-form');
const giftInput = get('gift');
const done = get('sheet-done');
const retry = get('sheet-retry');
const unwrapConfirmation = get('unwrap-confirmation');
const confirmUnwrap = get('confirm-unwrap');
const cancelUnwrap = get('cancel-unwrap');
let unwrapAction;
const authorSelect = get('author');
const personalList = get('personal-list');
const openedGifts = get('opened-gifts');
const openedPanel = get('opened-panel');
const openedFilters = get('opened-filters').querySelectorAll('button');
const openedList = get('opened-list');
const openedRow = get('opened-row');
let openedFilter = 'all';
const completeGift = get('complete-gift');
const assignAuthor = get('assign-author');
let assignAction;
let completionAction;

const client = createCalendarClient(database);
const storageKey = 'lovecember-password';
const legacyStorageKey = 'lovecember-pin';
const authorStorageKey = 'lovecember-session-author';
const descriptions = { empty: 'пусто', sealed: 'подарок запечатан', opened: 'подарок открыт' };
const weekdayNames = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

let accessPin = readStoredValue(storageKey, isPassword);
let sessionAuthor = readStoredValue(authorStorageKey, (value) => ['owner', 'margo'].includes(value));
if (!sessionAuthor) accessPin = '';
let accessMode;
let entries = new Map();
let pending = false;
let refreshSequence = 0;
let selectedDay;
let returnFocus;
let retryAction;
let removeAction;

function readStoredValue(key, validate) {
  // Migrate an existing signed-in tab after the first upgrade.
  for (const storageName of ['localStorage', 'sessionStorage']) {
    try {
      const value = window[storageName].getItem(key);
      if (validate(value)) return value;
    } catch {}
  }
  return '';
}

function rememberPin(value) {
  accessPin = value;
  try {
    if (value) localStorage.setItem(storageKey, value);
    else localStorage.removeItem(storageKey);
  } catch {
    // The in-memory session remains usable when persistent storage is blocked.
  }
  try {
    sessionStorage.removeItem(storageKey);
    sessionStorage.removeItem(legacyStorageKey);
  } catch {}
}

function rememberAuthor(value) {
  sessionAuthor = value;
  try {
    if (value) localStorage.setItem(authorStorageKey, value);
    else localStorage.removeItem(authorStorageKey);
  } catch {}
  try { sessionStorage.removeItem(authorStorageKey); } catch {}
}

// Persist credentials from a session that was already authenticated before the update.
if (accessPin && sessionAuthor) {
  rememberPin(accessPin);
  rememberAuthor(sessionAuthor);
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
    const completed = entries.get(day)?.completed;
    button.lastChild.textContent = completed ? '✓' : status === 'sealed' ? '✦' : status === 'opened' ? '♥' : '';
    button.classList.toggle('completed', Boolean(completed));
    button.disabled = !client;
    button.setAttribute('aria-label', `${day} декабря, ${weekdayNames[day % 7]}, ${descriptions[status]}${completed ? ', выполнено' : ''}`);
    if (isDecember && today.getDate() === day) button.setAttribute('aria-current', 'date');
    else button.removeAttribute('aria-current');
  }
  connect.hidden = !client;
  openedGifts.hidden = !client;
  connect.textContent = accessPin ? 'Выйти' : 'Войти';
}

function showSheet({ title, date, copy, gift, form, canFinish, onRetry, onRemove }) {
  unwrapConfirmation.hidden = true;
  unwrapAction = undefined;
  personalList.hidden = true;
  personalList.replaceChildren();
  openedPanel.hidden = true;
  openedList.replaceChildren();
  completeGift.hidden = true;
  assignAuthor.hidden = true;
  assignAction = undefined;
  completionAction = undefined;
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
  pinInput.value = '';
  authorSelect.value = '';
}

async function loadAccess() {
  clearAccessForm();
  showSheet({ title: 'Проверяем доступ…' });
  try {
    const { mode } = await client.accessStatus();
    if (mode === 'setup_required') {
      showSheet({ title: 'Нужна настройка', copy: 'Пароль календаря ещё не настроен владельцем.', canFinish: true });
      return;
    }
    if (mode !== 'login') throw new Error('Unknown calendar access mode');
    accessMode = mode;
    accessSubmit.textContent = 'Войти';
    showSheet({ title: 'Только для двоих', copy: 'Введите общий пароль календаря.', form: 'access' });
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
  if (entry?.status === 'sealed') {
    showSheet({ title: 'Вы точно хотите распаковать подарок?', date: `${day} декабря` });
    unwrapAction = () => withRequest(() => unwrap(day, entry.gift_id));
    unwrapConfirmation.hidden = false;
    confirmUnwrap.focus({ preventScroll: true });
    return;
  }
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
  assignAuthor.hidden = Boolean(entry.author);
  assignAction = () => assignGiftAuthor(entry);
  completeGift.hidden = Boolean(entry.completed);
  completionAction = () => markCompleted(entry);
  giftCard.classList.remove('unwrapped');
  requestAnimationFrame(() => giftCard.classList.add('unwrapped'));
}



function assignGiftAuthor(entry) {
  if (!sessionAuthor) return openAccess();
  withRequest(async () => {
    try {
      const updated = await client.assignAuthor(accessPin, entry.day, entry.gift_id, sessionAuthor);
      entries.set(entry.day, updated);
      updateCalendar();
      showGift(updated, true);
    } catch (error) {
      if (error.code === 'PT401') return loseAccess();
      display(sheetError, error.code === 'PT409' ? 'Автор уже указан или подарок изменился. Откройте дату снова.' : 'Не удалось сохранить автора. Попробуйте ещё раз.');
    }
  });
}

function markCompleted(entry) {
  if (pending) return;
  display(sheetError);
  withRequest(async () => {
    const sequence = refreshSequence;
    try {
      const updated = await client.complete(accessPin, entry.day, entry.gift_id);
      if (sequence !== refreshSequence) return;
      entries.set(entry.day, updated);
      updateCalendar();
      if (openedPanel.hidden) showGift(updated, true);
      else renderOpenedList();
    } catch (error) {
      if (sequence !== refreshSequence) return;
      if (error.code === 'PT401') return loseAccess();
      if (error.code === 'PT409' && !openedPanel.hidden) {
        display(sheetError, `Подарок на ${entry.day} декабря изменился. Отметку не сохранили.`);
        setTimeout(refresh, 0);
        return;
      }
      display(sheetError, error.code === 'PT409' ? 'Подарок изменился. Откройте дату снова.' : 'Не удалось сохранить отметку. Попробуйте ещё раз.');
    }
  });
}

function loadOpenedList() {
  if (!accessPin) return openAccess(openedGifts);
  returnFocus = openedGifts;
  showSheet({ title: 'Загружаем подарки…' });
  withRequest(async () => {
    const sequence = refreshSequence;
    try {
      const result = await client.list(accessPin);
      if (sequence !== refreshSequence) return;
      showOpenedList(result);
    } catch (error) {
      if (sequence !== refreshSequence) return;
      if (error.code === 'PT401') return loseAccess();
      showSheet({ title: 'Список недоступен', copy: 'Проверьте связь и попробуйте ещё раз.', onRetry: loadOpenedList });
    }
  });
}

function showOpenedList(result) {
  showSheet({ title: 'Открытые подарки', canFinish: true });
  openedFilter = 'all';
  openedPanel.hidden = false;
  applyEntries(result);
}

function renderOpenedList() {
  for (const button of openedFilters) {
    button.setAttribute('aria-pressed', String(button.value === openedFilter));
  }
  const gifts = [...entries.values()].filter((entry) => {
    if (entry.status !== 'opened') return false;
    if (openedFilter === 'completed') return entry.completed;
    if (openedFilter === 'pending') return !entry.completed;
    return true;
  });
  const emptyMessages = {
    all: 'Вы ещё не открыли ни одного подарка.',
    pending: 'Нет невыполненных подарков.',
    completed: 'Пока нет выполненных подарков.',
  };
  display(get('opened-empty'), gifts.length ? '' : emptyMessages[openedFilter]);
  const authors = { owner: 'Ярик', margo: 'Марго' };
  gifts.forEach((entry, index) => {
    // Keep existing rows mounted so a refresh preserves the scroll position and focus.
    let row = openedList.children[index];
    if (!row || row.dataset.giftId !== entry.gift_id) {
      row = openedRow.content.firstElementChild.cloneNode(true);
      row.dataset.giftId = entry.gift_id;
      row.querySelector('p').textContent = entry.gift;
      const button = row.querySelector('button');
      button.setAttribute('aria-label', `Отметить подарок на ${entry.day} декабря как выполненный`);
      button.addEventListener('click', () => markCompleted(entry));
      if (openedList.children[index]) openedList.children[index].replaceWith(row);
      else openedList.append(row);
    }
    const author = authors[entry.author];
    row.querySelector('small').textContent = `${entry.day} декабря${author ? ' · ' + author : ''}`;
    row.querySelector('button').hidden = entry.completed;
    row.querySelector('.completed-label').hidden = !entry.completed;
  });
  while (openedList.children.length > gifts.length) openedList.lastElementChild.remove();
}

function showPersonalList() {
  if (!accessPin) return openAccess(get('my-gifts'));
  if (!sessionAuthor) return openAccess(get('my-gifts'));
  returnFocus = get('my-gifts');
  const author = sessionAuthor;
  showSheet({ title: 'Загружаем ваши подарки…' });
  withRequest(async () => {
    try {
      const gifts = await client.mine(accessPin, author);
      showSheet({ title: 'Мои подарки', copy: gifts.length ? '' : 'Здесь появятся подарки, которые вы запишете.', canFinish: true });
      personalList.hidden = false;
      for (const gift of gifts) {
        const row = document.createElement('p');
        const date = document.createElement('strong');
        date.textContent = `${gift.day} декабря${gift.completed ? ' ✓' : ''} — `;
        row.append(date, document.createTextNode(gift.gift));
        personalList.append(row);
      }
    } catch (error) {
      if (error.code === 'PT401') return loseAccess();
      showSheet({ title: 'Список недоступен', copy: 'Проверьте связь и попробуйте ещё раз.', canFinish: true });
    }
  });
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
  if (!openedPanel.hidden) renderOpenedList();
}

function loseAccess() {
  refreshSequence++;
  rememberPin('');
  rememberAuthor('');
  entries.clear();
  display(giftOutput);
  updateCalendar();
  display(notice, 'Войдите по общему паролю, чтобы увидеть подарки.');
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
  const disabled = sheet.querySelectorAll('button');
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
  const pin = pinInput.value;
  const author = authorSelect.value;
  if (!['owner', 'margo'].includes(author)) {
    display(sheetError, 'Выберите, кто вы.');
    return;
  }
  if (!isPassword(pin)) {
    display(sheetError, 'Введите общий пароль календаря целиком.');
    return;
  }
  display(sheetError);
  withRequest(async () => {
    try {
      const result = await client.list(pin);
      rememberPin(pin);
      rememberAuthor(author);
      clearAccessForm();
      if (returnFocus === openedGifts) return showOpenedList(result);
      applyEntries(result);
      sheet.close();
    } catch (error) {
      display(sheetError, error.code === 'PT401' ? 'Пароль не подошёл.' : 'Календарь недоступен. Попробуйте ещё раз.');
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
      const entry = await client.seal(accessPin, day, gift, sessionAuthor);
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
confirmUnwrap.addEventListener('click', () => unwrapAction?.());
cancelUnwrap.addEventListener('click', () => sheet.close());
removeGift.addEventListener('click', () => removeAction?.());
completeGift.addEventListener('click', () => completionAction?.());
assignAuthor.addEventListener('click', () => assignAction?.());
get('my-gifts').addEventListener('click', showPersonalList);
openedGifts.addEventListener('click', loadOpenedList);
for (const button of openedFilters) {
  button.addEventListener('click', () => {
    if (openedFilter === button.value) return;
    openedFilter = button.value;
    openedList.scrollTop = 0;
    renderOpenedList();
  });
}
sheet.addEventListener('cancel', (event) => {
  if (pending) event.preventDefault();
});
sheet.addEventListener('close', () => {
  clearAccessForm();
  giftInput.value = '';
  display(giftOutput);
  giftCard.hidden = true;
  personalList.replaceChildren();
  personalList.hidden = true;
  openedList.replaceChildren();
  openedPanel.hidden = true;
  completionAction = undefined;
  unwrapAction = undefined;
  unwrapConfirmation.hidden = true;
  removeAction = undefined;
  returnFocus?.focus({ preventScroll: true });
});

window.addEventListener('storage', (event) => {
  if ((event.key === storageKey && event.newValue === null) || event.key === null) {
    if (accessPin) loseAccess();
  }
});

document.addEventListener('visibilitychange', refresh);
window.addEventListener('focus', refresh);
window.addEventListener('online', refresh);
setInterval(refresh, 15000);
makeCalendar();
