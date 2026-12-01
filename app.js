/* Vayren Stock — local inventory and shipment manager. */
(() => {
  'use strict';

  const STORAGE = {
    products: 'vayren-stock-products-v1',
    shipments: 'vayren-stock-shipments-v1',
    theme: 'vayren-stock-theme-v1'
  };
  const LOW_STOCK_LIMIT = 2;
  const STATUSES = {
    packing: 'Нужно упаковать',
    shipped: 'Отправлено',
    delivered: 'Доставлено',
    returned: 'Возврат'
  };
  const CSV_HEADERS = [
    'Запись', 'ID', 'ID товара', 'Название', 'Артикул', 'Фото', 'Цена закупки',
    'Цена продажи', 'Количество', 'Ссылка объявления', 'Служба', 'Трек-номер',
    'Покупатель', 'Заметка', 'Срок отправки', 'Статус', 'Создано', 'Отправлено',
    'Доставлено', 'Возвращено'
  ];
  const $ = id => document.getElementById(id);
  const money = value => `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(Number(value) || 0)} ₽`;
  const normalize = value => String(value ?? '').trim().toLocaleLowerCase('ru-RU').replace(/\s+/g, ' ');

  let products = readArray(STORAGE.products);
  let shipments = readArray(STORAGE.shipments);
  let productPhoto = '';
  let toastTimer = 0;

  function readArray(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function persistData() {
    let oldProducts = null;
    let oldShipments = null;
    try {
      oldProducts = localStorage.getItem(STORAGE.products);
      oldShipments = localStorage.getItem(STORAGE.shipments);
      localStorage.setItem(STORAGE.products, JSON.stringify(products));
      localStorage.setItem(STORAGE.shipments, JSON.stringify(shipments));
    } catch {
      try {
        oldProducts === null ? localStorage.removeItem(STORAGE.products) : localStorage.setItem(STORAGE.products, oldProducts);
        oldShipments === null ? localStorage.removeItem(STORAGE.shipments) : localStorage.setItem(STORAGE.shipments, oldShipments);
      } catch { /* The browser may block storage in private mode. */ }
      products = readArray(STORAGE.products);
      shipments = readArray(STORAGE.shipments);
      render();
      showToast('Не удалось сохранить данные. Возможно, не хватает места для фотографий.');
      return false;
    }
    render();
    return true;
  }

  function uid() {
    return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3600);
  }

  function countWord(count, one, few, many) {
    const n = Math.abs(count) % 100;
    const last = n % 10;
    if (n > 10 && n < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }

  function setView(view) {
    ['dashboard', 'inventory', 'shipments'].forEach(name => {
      $(`${name}-view`).hidden = name !== view;
    });
    document.querySelectorAll('[data-view]').forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setTheme(theme, save = true) {
    const selected = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = selected;
    $('theme-icon').textContent = selected === 'dark' ? '☼' : '☾';
    $('theme-label').textContent = selected === 'dark' ? 'Светлая тема' : 'Тёмная тема';
    $('theme-toggle').setAttribute('aria-label', `Включить ${selected === 'dark' ? 'светлую' : 'тёмную'} тему`);
    document.querySelector('meta[name="theme-color"]').content = selected === 'dark' ? '#101012' : '#f1f1f3';
    if (save) {
      try { localStorage.setItem(STORAGE.theme, selected); } catch { /* Theme still works for this page view. */ }
    }
  }

  function render() {
    renderDashboard();
    renderProducts();
    renderShipments();
  }

  function renderDashboard() {
    const stockUnits = products.reduce((sum, product) => sum + Math.max(0, Number(product.quantity) || 0), 0);
    const activeShipments = shipments.filter(shipment => ['packing', 'shipped'].includes(shipment.status)).length;
    const reserved = shipments.filter(shipment => shipment.status === 'packing').length;
    const lowStock = products.filter(product => Number(product.quantity) > 0 && Number(product.quantity) <= LOW_STOCK_LIMIT);
    const frozenCapital = products.reduce((sum, product) => sum + (Number(product.purchasePrice) || 0) * (Number(product.quantity) || 0), 0)
      + shipments.filter(shipment => shipment.status === 'packing').reduce((sum, shipment) => sum + (Number(shipment.purchasePrice) || 0), 0);
    const expectedPayout = shipments.filter(shipment => ['packing', 'shipped'].includes(shipment.status))
      .reduce((sum, shipment) => sum + (Number(shipment.sellingPrice) || 0), 0);

    $('stat-stock').textContent = stockUnits;
    $('stat-active').textContent = activeShipments;
    $('stat-reserved').textContent = reserved;
    $('stat-low').textContent = lowStock.length;
    $('stat-capital').textContent = money(frozenCapital);
    $('stat-payout').textContent = money(expectedPayout);
    renderDashboardUrgent();
    renderDashboardLowStock(lowStock);
  }

  function renderDashboardUrgent() {
    const target = $('dashboard-urgent');
    target.replaceChildren();
    const urgent = shipments
      .filter(shipment => shipment.status === 'packing' && deadlineLabel(shipment.deadline))
      .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)))
      .slice(0, 4);
    if (!urgent.length) {
      addCompactEmpty(target, 'Нет срочных отправок. Сроки на сегодня и завтра появятся здесь.');
      return;
    }
    urgent.forEach(shipment => {
      const row = makeCompactRow(shipment.productTitle, `${deadlineLabel(shipment.deadline)} · ${shipment.service}`);
      target.append(row);
    });
  }

  function renderDashboardLowStock(items) {
    const target = $('dashboard-low-stock');
    target.replaceChildren();
    if (!items.length) {
      addCompactEmpty(target, 'Все товары пополнены или пока нет позиций с малым остатком.');
      return;
    }
    items.slice(0, 4).forEach(product => {
      target.append(makeCompactRow(product.title, `${product.sku} · осталось ${product.quantity} шт.`));
    });
  }

  function addCompactEmpty(target, message) {
    const empty = document.createElement('div');
    empty.className = 'compact-empty';
    empty.textContent = message;
    target.append(empty);
  }

  function makeCompactRow(title, note) {
    const row = document.createElement('div');
    row.className = 'compact-row';
    const main = document.createElement('div');
    main.className = 'compact-main';
    const name = document.createElement('div');
    name.className = 'compact-title';
    name.textContent = title;
    const detail = document.createElement('div');
    detail.className = 'compact-note';
    detail.textContent = note;
    main.append(name, detail);
    row.append(main);
    return row;
  }

  function imageBox(source, className = 'product-photo') {
    const box = document.createElement('div');
    box.className = className;
    if (!source) {
      box.textContent = 'Нет фото';
      return box;
    }
    const image = document.createElement('img');
    image.src = source;
    image.alt = 'Фото товара';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      box.replaceChildren();
      box.textContent = 'Фото недоступно';
    }, { once: true });
    box.append(image);
    return box;
  }

  function createButton(label, className, action, ariaLabel = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', action);
    return button;
  }

  function renderProducts() {
    const list = $('product-list');
    list.replaceChildren();
    const query = normalize($('inventory-search').value);
    const filter = $('inventory-filter').value;
    const filtered = products.filter(product => {
      const quantity = Number(product.quantity) || 0;
      const matchesQuery = !query || normalize(`${product.title} ${product.sku}`).includes(query);
      const matchesFilter = filter === 'all'
        || (filter === 'in-stock' && quantity > 0)
        || (filter === 'low' && quantity > 0 && quantity <= LOW_STOCK_LIMIT)
        || (filter === 'out' && quantity === 0);
      return matchesQuery && matchesFilter;
    }).sort((a, b) => a.title.localeCompare(b.title, 'ru'));

    $('inventory-count').textContent = `${filtered.length} ${countWord(filtered.length, 'товар', 'товара', 'товаров')}`;
    if (!filtered.length) {
      const message = products.length ? 'По заданным условиям товары не найдены.' : 'Склад пуст. Добавь первую карточку товара.';
      addEmptyState(list, message);
      return;
    }
    filtered.forEach(product => list.append(makeProductCard(product)));
  }

  function addEmptyState(target, message) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = message;
    target.append(empty);
  }

  function makeProductCard(product) {
    const card = document.createElement('article');
    card.className = 'product-card glass';
    const top = document.createElement('div');
    top.className = 'product-top';
    top.append(imageBox(product.photo));
    const details = document.createElement('div');
    details.className = 'product-details';
    const title = document.createElement('div');
    title.className = 'product-title';
    title.textContent = product.title;
    const sku = document.createElement('div');
    sku.className = 'product-sku';
    sku.textContent = `Артикул: ${product.sku}`;
    details.append(title, sku);
    if (product.listingUrl) {
      const listing = document.createElement('a');
      listing.className = 'product-listing';
      listing.href = product.listingUrl;
      listing.target = '_blank';
      listing.rel = 'noopener noreferrer';
      listing.textContent = 'Открыть объявление ↗';
      details.append(listing);
    }
    top.append(details);

    const values = document.createElement('div');
    values.className = 'product-values';
    values.append(valueCell('Закупка', money(product.purchasePrice)));
    values.append(valueCell('Продажа', money(product.sellingPrice)));
    values.append(valueCell('Маржа / шт.', money(Number(product.sellingPrice) - Number(product.purchasePrice))));

    const stockLine = document.createElement('div');
    stockLine.className = 'stock-line';
    const stock = document.createElement('span');
    const quantity = Number(product.quantity) || 0;
    stock.className = `stock-count${quantity === 0 ? ' out' : quantity <= LOW_STOCK_LIMIT ? ' low' : ''}`;
    stock.textContent = quantity === 0 ? 'Нет в наличии' : `В наличии: ${quantity} шт.`;
    const controls = document.createElement('div');
    controls.className = 'stock-controls';
    controls.append(createButton('−1', 'small-button', () => changeQuantity(product.id, -1), `Уменьшить остаток: ${product.title}`));
    controls.append(createButton('+1', 'small-button', () => changeQuantity(product.id, 1), `Увеличить остаток: ${product.title}`));
    const reserve = createButton('Резерв', 'small-button reserve', () => openShipmentModal(product.id), `Зарезервировать: ${product.title}`);
    reserve.disabled = quantity < 1;
    controls.append(reserve);
    stockLine.append(stock, controls);

    const actions = document.createElement('div');
    actions.className = 'product-actions';
    actions.append(createButton('Изменить', 'button button-secondary', () => openProductModal(product.id)));
    actions.append(createButton('Удалить', 'button button-secondary', () => deleteProduct(product)));
    card.append(top, values, stockLine, actions);
    return card;
  }

  function valueCell(label, value) {
    const cell = document.createElement('div');
    const caption = document.createElement('span');
    caption.className = 'value-label';
    caption.textContent = label;
    const amount = document.createElement('span');
    amount.className = 'value-number';
    amount.textContent = value;
    cell.append(caption, amount);
    return cell;
  }

  function changeQuantity(productId, delta) {
    const product = products.find(item => item.id === productId);
    if (!product) return;
    if (delta < 0 && Number(product.quantity) < 1) {
      showToast('Остаток уже равен нулю.');
      return;
    }
    product.quantity = Math.max(0, Number(product.quantity) + delta);
    if (persistData()) showToast('Остаток обновлён.');
  }

  function renderShipments() {
    const list = $('shipment-list');
    list.replaceChildren();
    const query = normalize($('shipment-search').value);
    const status = $('shipment-filter').value;
    const filtered = shipments.filter(shipment => {
      const text = normalize(`${shipment.productTitle} ${shipment.sku} ${shipment.service} ${shipment.trackingNumber} ${shipment.buyerName} ${shipment.note}`);
      return (!query || text.includes(query)) && (status === 'all' || shipment.status === status);
    }).sort((a, b) => {
      const aDue = a.status === 'packing' && a.deadline ? a.deadline : '9999-12-31';
      const bDue = b.status === 'packing' && b.deadline ? b.deadline : '9999-12-31';
      return aDue.localeCompare(bDue) || Number(b.createdAt) - Number(a.createdAt);
    });

    $('shipment-count').textContent = `${filtered.length} ${countWord(filtered.length, 'отправка', 'отправки', 'отправок')}`;
    if (!filtered.length) {
      addEmptyState(list, shipments.length ? 'По заданным условиям отправки не найдены.' : 'Отправок пока нет. Создай отправку из карточки товара.');
      return;
    }
    filtered.forEach(shipment => list.append(makeShipmentCard(shipment)));
  }

  function makeShipmentCard(shipment) {
    const card = document.createElement('article');
    card.className = `shipment-card glass${deadlineLabel(shipment.deadline, shipment.status) ? ' is-urgent' : ''}`;
    const head = document.createElement('div');
    head.className = 'shipment-head';
    const product = products.find(item => item.id === shipment.productId);
    const productBlock = document.createElement('div');
    productBlock.className = 'shipment-product';
    productBlock.append(imageBox(product?.photo || '', 'product-photo'));
    const description = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'shipment-title';
    title.textContent = shipment.productTitle;
    const meta = document.createElement('div');
    meta.className = 'shipment-meta';
    meta.textContent = `Артикул: ${shipment.sku || '—'} · Создано ${new Date(shipment.createdAt).toLocaleDateString('ru-RU')}`;
    description.append(title, meta);
    productBlock.append(description);
    const badge = document.createElement('span');
    badge.className = 'status-badge';
    badge.dataset.status = shipment.status;
    badge.textContent = STATUSES[shipment.status] || 'Неизвестный статус';
    head.append(productBlock, badge);

    const info = document.createElement('div');
    info.className = 'shipment-info';
    addInfoChip(info, shipment.service);
    if (shipment.trackingNumber) info.append(makeTrackingCopyButton(shipment.trackingNumber));
    if (shipment.buyerName) addInfoChip(info, `Покупатель: ${shipment.buyerName}`);
    const due = deadlineLabel(shipment.deadline, shipment.status);
    if (shipment.deadline) addInfoChip(info, `Срок: ${formatDate(shipment.deadline)}`);
    if (due) addInfoChip(info, due, 'urgent');
    if (shipment.status === 'delivered') {
      addInfoChip(info, `Выручка: ${money(shipment.sellingPrice)}`);
      addInfoChip(info, `Маржа: ${money(Number(shipment.sellingPrice) - Number(shipment.purchasePrice))}`);
    }

    card.append(head, info);
    if (shipment.note) {
      const note = document.createElement('p');
      note.className = 'shipment-note';
      note.textContent = shipment.note;
      card.append(note);
    }
    const actions = document.createElement('div');
    actions.className = 'shipment-actions';
    actions.append(createButton('Изменить детали', 'button button-secondary', () => openShipmentModal('', shipment.id)));
    if (!shipment.trackingNumber) {
      const addTrackingButton = createButton('Добавить трек', 'button button-secondary', () => {
        const editor = makeInlineTrackingEditor(shipment.id, addTrackingButton);
        actions.replaceChild(editor, addTrackingButton);
        editor.querySelector('input').focus();
      });
      actions.append(addTrackingButton);
    }
    if (shipment.status === 'packing') {
      actions.append(createButton('Отправлено →', 'button button-primary', () => updateShipmentStatus(shipment.id, 'shipped')));
      actions.append(createButton('Возврат', 'button button-secondary', () => updateShipmentStatus(shipment.id, 'returned')));
    } else if (shipment.status === 'shipped') {
      actions.append(createButton('Доставлено ✓', 'button button-primary', () => updateShipmentStatus(shipment.id, 'delivered')));
      actions.append(createButton('Возврат', 'button button-secondary', () => updateShipmentStatus(shipment.id, 'returned')));
    }
    card.append(actions);
    return card;
  }

  function addInfoChip(parent, text, className = '') {
    const chip = document.createElement('span');
    chip.className = `info-chip${className ? ` ${className}` : ''}`;
    chip.textContent = text;
    parent.append(chip);
  }

  function makeTrackingCopyButton(trackingNumber) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'info-chip tracking-copy';
    button.setAttribute('aria-label', `Скопировать трек-номер ${trackingNumber}`);
    const label = document.createElement('span');
    label.textContent = `Трек: ${trackingNumber}`;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.8');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    back.setAttribute('x', '8'); back.setAttribute('y', '8'); back.setAttribute('width', '12'); back.setAttribute('height', '12'); back.setAttribute('rx', '2');
    const front = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    front.setAttribute('d', 'M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3');
    icon.append(back, front);
    button.append(label, icon);
    button.addEventListener('click', () => copyTrackingNumber(trackingNumber));
    return button;
  }

  function makeInlineTrackingEditor(shipmentId, addTrackingButton) {
    const form = document.createElement('form');
    form.className = 'inline-tracking-editor';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 80;
    input.required = true;
    input.autocomplete = 'off';
    input.placeholder = 'Трек-номер';
    input.setAttribute('aria-label', 'Трек-номер отправки');
    const saveButton = createButton('Сохранить', 'button button-primary', () => form.requestSubmit());
    const cancelButton = createButton('Отмена', 'button button-secondary', () => form.replaceWith(addTrackingButton));
    form.append(input, saveButton, cancelButton);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const trackingNumber = input.value.trim();
      const shipment = shipments.find(item => item.id === shipmentId);
      if (!shipment || !trackingNumber) return;
      shipment.trackingNumber = trackingNumber;
      if (persistData()) showToast('Трек-номер сохранён.');
    });
    return form;
  }

  async function copyTrackingNumber(trackingNumber) {
    const fallbackCopy = () => {
      const field = document.createElement('textarea');
      field.value = trackingNumber;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { /* Clipboard fallback is unavailable. */ }
      field.remove();
      return copied;
    };

    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(trackingNumber);
      else if (!fallbackCopy()) throw new Error('Clipboard unavailable');
      showToast('Трек-номер скопирован');
    } catch {
      showToast(fallbackCopy() ? 'Трек-номер скопирован' : 'Не удалось скопировать трек-номер.');
    }
  }

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function deadlineLabel(deadline, status = 'packing') {
    if (!deadline || status !== 'packing') return '';
    const today = localDateKey();
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = localDateKey(tomorrowDate);
    if (deadline < today) return 'Срок прошёл';
    if (deadline === today) return 'Сдать сегодня';
    if (deadline === tomorrow) return 'Сдать завтра';
    return '';
  }

  function formatDate(date) {
    if (!date) return 'Не задан';
    const [year, month, day] = date.split('-');
    return `${day}.${month}.${year}`;
  }

  function showModal(id) {
    $(id).hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    $(id).hidden = true;
    document.body.style.overflow = '';
  }

  function isSafeWebUrl(value, image = false) {
    if (!value) return true;
    try {
      const url = new URL(value);
      if (image && url.protocol !== 'https:') return false;
      return url.protocol === 'https:' || (!image && url.protocol === 'http:');
    } catch {
      return false;
    }
  }

  async function compressImage(file) {
    if (!file || !file.type.startsWith('image/')) return '';
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 450 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close();
      throw new Error('Canvas is unavailable');
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', .7);
  }

  function showProductPhotoPreview(source) {
    const preview = $('product-photo-preview');
    if (!source) {
      preview.hidden = true;
      preview.removeAttribute('src');
      return;
    }
    preview.src = source;
    preview.hidden = false;
  }

  function openProductModal(productId = '') {
    $('product-form').reset();
    const product = products.find(item => item.id === productId);
    $('product-id').value = product?.id || '';
    $('product-title').value = product?.title || '';
    $('product-sku').value = product?.sku || '';
    $('product-quantity').value = product?.quantity ?? 1;
    $('product-purchase').value = product?.purchasePrice ?? 0;
    $('product-selling').value = product?.sellingPrice ?? 0;
    $('product-listing').value = product?.listingUrl || '';
    $('product-photo-url').value = product?.photo?.startsWith('data:image/') ? '' : product?.photo || '';
    productPhoto = product?.photo?.startsWith('data:image/') ? product.photo : '';
    $('product-modal-title').textContent = product ? 'Изменить товар' : 'Новый товар';
    showProductPhotoPreview(productPhoto || $('product-photo-url').value);
    showModal('product-modal');
    $('product-title').focus();
  }

  function saveProduct(event) {
    event.preventDefault();
    const id = $('product-id').value;
    const title = $('product-title').value.trim();
    const sku = $('product-sku').value.trim();
    const quantity = Number($('product-quantity').value);
    const purchasePrice = Number($('product-purchase').value);
    const sellingPrice = Number($('product-selling').value);
    const listingUrl = $('product-listing').value.trim();
    const photoUrl = $('product-photo-url').value.trim();

    if (!title || !sku || !Number.isInteger(quantity) || quantity < 0 || !Number.isFinite(purchasePrice) || purchasePrice < 0 || !Number.isFinite(sellingPrice) || sellingPrice < 0) {
      showToast('Проверь название, артикул, остаток и цены.');
      return;
    }
    if (listingUrl && !isSafeWebUrl(listingUrl)) {
      showToast('Ссылка на объявление должна начинаться с http:// или https://.');
      return;
    }
    if (!productPhoto && photoUrl && !isSafeWebUrl(photoUrl, true)) {
      showToast('Для фото используй ссылку, начинающуюся с https://.');
      return;
    }
    const duplicateSku = products.some(item => item.id !== id && normalize(item.sku) === normalize(sku));
    if (duplicateSku) {
      showToast('Такой артикул уже есть. Укажи другой.');
      return;
    }

    const existing = products.find(item => item.id === id);
    const record = {
      id: existing?.id || uid(), title, sku, quantity, purchasePrice, sellingPrice,
      listingUrl, photo: productPhoto || photoUrl, createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now()
    };
    if (existing) products = products.map(item => item.id === id ? record : item);
    else products.unshift(record);
    if (persistData()) {
      closeModal('product-modal');
      showToast(existing ? 'Карточка товара обновлена.' : 'Товар добавлен на склад.');
    }
  }

  function deleteProduct(product) {
    const hasActiveShipment = shipments.some(item => item.productId === product.id && ['packing', 'shipped'].includes(item.status));
    if (hasActiveShipment) {
      showToast('Нельзя удалить товар, пока его отправка активна.');
      return;
    }
    if (!confirm(`Удалить «${product.title}» со склада? История завершённых отправок сохранится.`)) return;
    products = products.filter(item => item.id !== product.id);
    shipments = shipments.map(item => item.productId === product.id ? { ...item, productId: '' } : item);
    if (persistData()) showToast('Товар удалён со склада.');
  }

  function fillShipmentProducts(selectedId = '', editing = false) {
    const select = $('shipment-product');
    select.replaceChildren();
    const options = products.filter(product => Number(product.quantity) > 0 || (editing && product.id === selectedId));
    options.forEach(product => {
      const option = document.createElement('option');
      option.value = product.id;
      option.textContent = `${product.title} · ${product.sku} · ${product.quantity} шт.`;
      select.append(option);
    });
    select.value = selectedId || options[0]?.id || '';
    select.disabled = editing;
    if (!options.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Нет товаров в наличии';
      select.append(option);
      select.disabled = true;
    }
  }

  function openShipmentModal(productId = '', shipmentId = '') {
    const shipment = shipments.find(item => item.id === shipmentId);
    if (!shipment && !products.some(item => Number(item.quantity) > 0)) {
      showToast('На складе нет доступных товаров для резерва.');
      return;
    }
    $('shipment-form').reset();
    $('shipment-id').value = shipment?.id || '';
    fillShipmentProducts(shipment?.productId || productId, Boolean(shipment));
    $('shipment-service').value = shipment?.service || 'Авито × EXMAIL';
    $('shipment-tracking').value = shipment?.trackingNumber || '';
    $('shipment-deadline').value = shipment?.deadline || '';
    $('shipment-buyer').value = shipment?.buyerName || '';
    $('shipment-note').value = shipment?.note || '';
    $('shipment-modal-title').textContent = shipment ? 'Детали отправки' : 'Зарезервировать товар';
    $('shipment-form-hint').textContent = shipment
      ? 'Изменение данных не меняет остаток товара.'
      : 'При создании отправки одна единица спишется со склада и будет зарезервирована до отправки.';
    $('shipment-form').querySelector('[type="submit"]').textContent = shipment ? 'Сохранить детали' : 'Создать отправку';
    showModal('shipment-modal');
    $('shipment-product').focus();
  }

  function saveShipment(event) {
    event.preventDefault();
    const id = $('shipment-id').value;
    const service = $('shipment-service').value;
    const trackingNumber = $('shipment-tracking').value.trim();
    const deadline = $('shipment-deadline').value;
    const buyerName = $('shipment-buyer').value.trim();
    const note = $('shipment-note').value.trim();
    const existing = shipments.find(item => item.id === id);

    if (existing) {
      shipments = shipments.map(item => item.id === id ? { ...item, service, trackingNumber, deadline, buyerName, note, updatedAt: Date.now() } : item);
      if (persistData()) {
        closeModal('shipment-modal');
        showToast('Детали отправки сохранены.');
      }
      return;
    }

    const product = products.find(item => item.id === $('shipment-product').value);
    if (!product || Number(product.quantity) < 1) {
      showToast('Этого товара уже нет в наличии. Обнови склад и попробуй снова.');
      closeModal('shipment-modal');
      return;
    }
    product.quantity = Number(product.quantity) - 1;
    shipments.unshift({
      id: uid(), productId: product.id, productTitle: product.title, sku: product.sku,
      purchasePrice: Number(product.purchasePrice), sellingPrice: Number(product.sellingPrice),
      service, trackingNumber, buyerName, note, deadline, status: 'packing', createdAt: Date.now(),
      shippedAt: null, deliveredAt: null, returnedAt: null
    });
    if (persistData()) {
      closeModal('shipment-modal');
      showToast('Товар зарезервирован, отправка создана.');
    }
  }

  function updateShipmentStatus(shipmentId, nextStatus) {
    const shipment = shipments.find(item => item.id === shipmentId);
    if (!shipment) return;
    if (nextStatus === 'shipped' && shipment.status === 'packing') {
      shipment.status = 'shipped';
      shipment.shippedAt = Date.now();
    } else if (nextStatus === 'delivered' && shipment.status === 'shipped') {
      shipment.status = 'delivered';
      shipment.deliveredAt = Date.now();
    } else if (nextStatus === 'returned' && ['packing', 'shipped'].includes(shipment.status)) {
      if (!confirm(`Вернуть «${shipment.productTitle}» на склад? Остаток увеличится на 1.`)) return;
      const product = products.find(item => item.id === shipment.productId);
      if (!product) {
        showToast('Не найден товар для возврата. Проверь карточку склада.');
        return;
      }
      product.quantity = Number(product.quantity) + 1;
      shipment.status = 'returned';
      shipment.returnedAt = Date.now();
    } else {
      return;
    }
    if (persistData()) showToast(`Статус отправки: ${STATUSES[nextStatus]}.`);
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function dateStamp() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function exportJson() {
    const backup = { format: 'avito-stock-database', version: 1, exportedAt: new Date().toISOString(), products, shipments };
    downloadFile(`vayren-stock-${dateStamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
    showToast('JSON-копия скачана.');
  }

  function csvCell(value) {
    const text = String(value ?? '');
    return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function exportCsv() {
    const rows = [CSV_HEADERS];
    products.forEach(product => rows.push([
      'Товар', product.id, '', product.title, product.sku, product.photo, product.purchasePrice,
      product.sellingPrice, product.quantity, product.listingUrl, '', '', '', '', '', '', product.createdAt, '', '', ''
    ]));
    shipments.forEach(shipment => rows.push([
      'Отправка', shipment.id, shipment.productId, shipment.productTitle, shipment.sku, '', shipment.purchasePrice,
      shipment.sellingPrice, 1, '', shipment.service, shipment.trackingNumber, shipment.buyerName, shipment.note,
      shipment.deadline, shipment.status, shipment.createdAt, shipment.shippedAt || '', shipment.deliveredAt || '', shipment.returnedAt || ''
    ]));
    const csv = `\ufeff${rows.map(row => row.map(csvCell).join(';')).join('\r\n')}`;
    downloadFile(`vayren-stock-${dateStamp()}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('CSV-файл скачан.');
  }

  function parseCsv(text) {
    const source = text.replace(/^\ufeff/, '');
    const firstLine = source.split(/\r?\n/, 1)[0];
    const delimiter = firstLine.includes(';') ? ';' : ',';
    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;

    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      if (quoted) {
        if (char === '"' && source[index + 1] === '"') {
          value += '"';
          index += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          value += char;
        }
      } else if (char === '"' && value === '') {
        quoted = true;
      } else if (char === delimiter) {
        row.push(value);
        value = '';
      } else if (char === '\n' || char === '\r') {
        if (char === '\r' && source[index + 1] === '\n') index += 1;
        row.push(value);
        if (row.some(cell => cell !== '')) rows.push(row);
        row = [];
        value = '';
      } else {
        value += char;
      }
    }
    if (quoted) throw new Error('В CSV-файле не закрыты кавычки.');
    if (value !== '' || row.length) {
      row.push(value);
      if (row.some(cell => cell !== '')) rows.push(row);
    }
    return rows;
  }

  function csvToDatabase(text) {
    const rows = parseCsv(text);
    if (rows.length < 1 || CSV_HEADERS.some((header, index) => rows[0][index] !== header)) {
      throw new Error('Не распознаны заголовки CSV. Импортируй файл, скачанный из этого приложения.');
    }
    const records = rows.slice(1).map(row => Object.fromEntries(CSV_HEADERS.map((header, index) => [header, row[index] || ''])));
    const productsFromCsv = [];
    const shipmentsFromCsv = [];
    const number = value => value === '' ? NaN : Number(String(value).replace(',', '.'));

    records.forEach(record => {
      if (record['Запись'] === 'Товар') {
        productsFromCsv.push({
          id: record.ID, title: record['Название'], sku: record['Артикул'], photo: record['Фото'],
          purchasePrice: number(record['Цена закупки']), sellingPrice: number(record['Цена продажи']),
          quantity: number(record['Количество']), listingUrl: record['Ссылка объявления'], createdAt: number(record['Создано'])
        });
      } else if (record['Запись'] === 'Отправка') {
        shipmentsFromCsv.push({
          id: record.ID, productId: record['ID товара'], productTitle: record['Название'], sku: record['Артикул'],
          purchasePrice: number(record['Цена закупки']), sellingPrice: number(record['Цена продажи']),
          service: record['Служба'], trackingNumber: record['Трек-номер'], buyerName: record['Покупатель'],
          note: record['Заметка'], deadline: record['Срок отправки'], status: record['Статус'],
          createdAt: number(record['Создано']), shippedAt: record['Отправлено'] ? number(record['Отправлено']) : null,
          deliveredAt: record['Доставлено'] ? number(record['Доставлено']) : null,
          returnedAt: record['Возвращено'] ? number(record['Возвращено']) : null
        });
      } else {
        throw new Error('В CSV есть неизвестный тип записи.');
      }
    });
    return { format: 'avito-stock-database', version: 1, products: productsFromCsv, shipments: shipmentsFromCsv };
  }

  function validateDatabase(data) {
    if (!data || data.format !== 'avito-stock-database' || data.version !== 1 || !Array.isArray(data.products) || !Array.isArray(data.shipments)) {
      throw new Error('Это не копия Vayren Stock. Выбери JSON или CSV, экспортированный из приложения.');
    }
    const productIds = new Set();
    const skus = new Set();
    const nextProducts = data.products.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`Не удалось проверить товар №${index + 1}.`);
      const { id, title, sku } = item;
      const quantity = Number(item.quantity);
      const purchasePrice = Number(item.purchasePrice);
      const sellingPrice = Number(item.sellingPrice);
      const listingUrl = String(item.listingUrl || '');
      const photo = String(item.photo || '');
      if (typeof id !== 'string' || !id || productIds.has(id) || typeof title !== 'string' || !title.trim() || typeof sku !== 'string' || !sku.trim()) {
        throw new Error(`В копии неверные данные товара №${index + 1}.`);
      }
      if (!Number.isInteger(quantity) || quantity < 0 || ![purchasePrice, sellingPrice].every(value => Number.isFinite(value) && value >= 0)) {
        throw new Error(`Проверь цены и остаток товара №${index + 1}.`);
      }
      if (listingUrl && !isSafeWebUrl(listingUrl)) throw new Error(`Ссылка объявления товара №${index + 1} некорректна.`);
      if (photo && !photo.startsWith('data:image/') && !isSafeWebUrl(photo, true)) throw new Error(`Ссылка или фото товара №${index + 1} некорректны.`);
      const normalizedSku = normalize(sku);
      if (skus.has(normalizedSku)) throw new Error('В копии повторяется артикул товара.');
      productIds.add(id);
      skus.add(normalizedSku);
      return { id, title, sku, quantity, purchasePrice, sellingPrice, listingUrl, photo, createdAt: Number(item.createdAt) || Date.now() };
    });

    const shipmentIds = new Set();
    const nextShipments = data.shipments.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`Не удалось проверить отправку №${index + 1}.`);
      const { id, productId, productTitle, sku, status } = item;
      const purchasePrice = Number(item.purchasePrice);
      const sellingPrice = Number(item.sellingPrice);
      const service = String(item.service || '');
      const deadline = String(item.deadline || '');
      const createdAt = Number(item.createdAt);
      if (typeof id !== 'string' || !id || shipmentIds.has(id) || typeof productId !== 'string' || typeof productTitle !== 'string' || !productTitle.trim() || typeof sku !== 'string' || !Object.hasOwn(STATUSES, status)) {
        throw new Error(`В копии неверные данные отправки №${index + 1}.`);
      }
      if (!service || !Number.isFinite(purchasePrice) || purchasePrice < 0 || !Number.isFinite(sellingPrice) || sellingPrice < 0 || !Number.isFinite(createdAt)) {
        throw new Error(`Проверь суммы и службу доставки отправки №${index + 1}.`);
      }
      if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new Error(`Срок отправки №${index + 1} имеет неверный формат.`);
      if (['packing', 'shipped'].includes(status) && !productIds.has(productId)) throw new Error(`Для активной отправки №${index + 1} не найден товар.`);
      if (productId && !productIds.has(productId) && ['packing', 'shipped'].includes(status)) throw new Error(`Проверь связь отправки №${index + 1} с товаром.`);
      shipmentIds.add(id);
      return {
        id, productId, productTitle, sku, purchasePrice, sellingPrice, service,
        trackingNumber: String(item.trackingNumber || ''), buyerName: String(item.buyerName || ''),
        note: String(item.note || ''), deadline, status, createdAt,
        shippedAt: Number(item.shippedAt) || null, deliveredAt: Number(item.deliveredAt) || null,
        returnedAt: Number(item.returnedAt) || null
      };
    });
    return { products: nextProducts, shipments: nextShipments };
  }

  async function importData(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = file.name.toLocaleLowerCase('ru-RU').endsWith('.csv') ? csvToDatabase(text) : JSON.parse(text);
      const checked = validateDatabase(data);
      const approved = confirm(`В файле ${checked.products.length} ${countWord(checked.products.length, 'товар', 'товара', 'товаров')} и ${checked.shipments.length} ${countWord(checked.shipments.length, 'отправка', 'отправки', 'отправок')}. Текущие записи будут заменены. Продолжить?`);
      if (!approved) {
        showToast('Импорт отменён. Текущие записи не изменились.');
        return;
      }
      products = checked.products;
      shipments = checked.shipments;
      if (persistData()) showToast('Данные восстановлены из файла.');
    } catch (error) {
      showToast(error.message || 'Не удалось прочитать файл.');
    } finally {
      event.target.value = '';
    }
  }

  function loadDemoData() {
    if ((products.length || shipments.length)
      && !confirm('Демо-данные заменят все товары и отправки в текущей базе. Продолжить?')) return;

    const now = Date.now();
    const deadlineIn = days => {
      const date = new Date();
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() + days);
      return localDateKey(date);
    };
    const ids = { jacket: uid(), sneakers: uid(), backpack: uid(), sweatshirt: uid() };
    products = [
      { id: ids.jacket, title: 'Куртка Columbia Powder Lite', sku: 'COL-PL-M', purchasePrice: 4200, sellingPrice: 6900, quantity: 18, listingUrl: '', photo: '', createdAt: now - 86400000 * 12 },
      { id: ids.sneakers, title: 'Кроссовки Nike Air Force 1', sku: 'NK-AF1-42', purchasePrice: 5500, sellingPrice: 7900, quantity: 2, listingUrl: '', photo: '', createdAt: now - 86400000 * 8 },
      { id: ids.backpack, title: 'Рюкзак Herschel Classic', sku: 'HSC-CL-01', purchasePrice: 2300, sellingPrice: 3600, quantity: 1, listingUrl: '', photo: '', createdAt: now - 86400000 * 5 },
      { id: ids.sweatshirt, title: 'Свитшот Nike Club Fleece', sku: 'NK-CF-L', purchasePrice: 1800, sellingPrice: 3000, quantity: 0, listingUrl: '', photo: '', createdAt: now - 86400000 * 3 }
    ];
    shipments = [
      {
        id: uid(), productId: ids.jacket, productTitle: 'Куртка Columbia Powder Lite', sku: 'COL-PL-M',
        purchasePrice: 4200, sellingPrice: 6900, service: 'СДЭК', trackingNumber: '', buyerName: 'Покупатель Авито',
        note: 'Проверить комплектность перед упаковкой.', deadline: deadlineIn(0), status: 'packing',
        createdAt: now - 3600000, shippedAt: null, deliveredAt: null, returnedAt: null
      },
      {
        id: uid(), productId: ids.sneakers, productTitle: 'Кроссовки Nike Air Force 1', sku: 'NK-AF1-42',
        purchasePrice: 5500, sellingPrice: 7900, service: 'Почта России', trackingNumber: '8000 1234 5678', buyerName: 'Покупатель Авито',
        note: '', deadline: deadlineIn(1), status: 'shipped', createdAt: now - 86400000,
        shippedAt: now - 7200000, deliveredAt: null, returnedAt: null
      },
      {
        id: uid(), productId: ids.sweatshirt, productTitle: 'Свитшот Nike Club Fleece', sku: 'NK-CF-L',
        purchasePrice: 1800, sellingPrice: 3000, service: 'Boxberry', trackingNumber: 'BX-2026-00418', buyerName: 'Покупатель Авито',
        note: '', deadline: deadlineIn(-1), status: 'delivered', createdAt: now - 86400000 * 4,
        shippedAt: now - 86400000 * 3, deliveredAt: now - 86400000, returnedAt: null
      }
    ];
    if (persistData()) showToast('Демо-данные загружены: 4 товара и 3 отправки.');
  }

  // Navigation and page controls.
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
  document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => setView(button.dataset.go)));
  document.querySelectorAll('[data-action="new-shipment"]').forEach(button => button.addEventListener('click', () => openShipmentModal()));
  $('theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('add-product-button').addEventListener('click', () => openProductModal());
  $('add-shipment-button').addEventListener('click', () => openShipmentModal());
  $('inventory-search').addEventListener('input', renderProducts);
  $('inventory-filter').addEventListener('change', renderProducts);
  $('shipment-search').addEventListener('input', renderShipments);
  $('shipment-filter').addEventListener('change', renderShipments);
  $('product-form').addEventListener('submit', saveProduct);
  $('shipment-form').addEventListener('submit', saveShipment);
  $('export-json').addEventListener('click', exportJson);
  $('export-csv').addEventListener('click', exportCsv);
  $('import-data-button').addEventListener('click', () => $('import-data-file').click());
  $('import-data-file').addEventListener('change', importData);
  $('load-demo-data').addEventListener('click', loadDemoData);

  $('product-photo-file').addEventListener('change', async () => {
    try {
      productPhoto = await compressImage($('product-photo-file').files[0]);
      if (productPhoto) {
        $('product-photo-url').value = '';
        showProductPhotoPreview(productPhoto);
      }
    } catch {
      productPhoto = '';
      showToast('Не получилось открыть фото. Попробуй другое изображение.');
    }
  });
  $('product-photo-url').addEventListener('input', () => {
    productPhoto = '';
    $('product-photo-file').value = '';
    showProductPhotoPreview($('product-photo-url').value.trim());
  });

  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => closeModal(button.dataset.close)));
  document.querySelectorAll('.modal-backdrop').forEach(backdrop => backdrop.addEventListener('click', event => {
    if (event.target === backdrop) closeModal(backdrop.id);
  }));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') document.querySelectorAll('.modal-backdrop:not([hidden])').forEach(modal => closeModal(modal.id));
  });

  // Product and shipment dialog setup.
  $('product-form').addEventListener('reset', () => { productPhoto = ''; showProductPhotoPreview(''); });

  let savedTheme = 'dark';
  try { savedTheme = localStorage.getItem(STORAGE.theme) || 'dark'; } catch { /* Default to dark when storage is unavailable. */ }
  setTheme(savedTheme, false);
  render();
})();
