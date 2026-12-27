/* Реквизиты и ссылки заполняются только здесь: они подставляются на все страницы.
   Пустое значение показывается на странице жёлтой пометкой «заполнить». */
const SITE = {
  owner: 'Мартиросов Григорий Сейранович',      // ФИО индивидуального предпринимателя полностью
  ownerGen: 'Мартиросова Григория Сейрановича',  // оно же в родительном падеже: «предложение ... кого»
  inn: '772591742027',        // ИНН
  ogrnip: '319774600492437',     // ОГРНИП
  address: '115487, г. Москва, 2-й Нагатинский проезд, д. 2/2, к. 1',    // адрес для писем
  telegram: '',   // имя бота в Telegram без @; пока пусто, строки на сайте нет
  email: 'fflitebox@gmail.com',      // почта поддержки (только в документах)
  phone: '+7 (903) 964-72-63',      // телефон
  bank: 'Т-Банк',       // банк, который принимает оплату
  docdate: '27 декабря 2026 года',    // дата публикации документов
  windows: 'download/vampn-setup-0.2.2.38.exe',    // ссылка на установщик для Windows
  macos: 'download/vampn-0.2.2.38.pkg',      // ссылка на пакет для macOS
  android: 'download/vampn-1.1.2.96.apk',    // ссылка на APK
  windowsVersion: '0.2.2.38',  // номера версий: меняются вместе с файлами
  macosVersion: '0.2.2.38',
  androidVersion: '1.1.2.96',
};

const LABELS = {
  owner: 'ФИО ИП', ownerGen: 'ФИО ИП', inn: 'ИНН', ogrnip: 'ОГРНИП', address: 'адрес', telegram: 'Telegram', email: 'почта поддержки',
  phone: 'телефон', bank: 'название банка', docdate: 'дата публикации',
};

for (const el of document.querySelectorAll('[data-fill]')) {
  const key = el.dataset.fill;
  const value = SITE[key];
  if (!value && key === 'telegram') {
    el.closest('.foot-tg').remove(); // бота ещё нет: строка появится сама, когда впишем имя
  } else if (!value) {
    el.textContent = `заполнить: ${LABELS[key] || key}`;
    el.classList.add('todo');
  } else if (key === 'email') {
    const a = document.createElement('a');
    a.href = `mailto:${value}`;
    a.textContent = value;
    el.replaceChildren(a);
  } else if (key === 'telegram') {
    const name = value.replace(/^(https?:\/\/)?(t\.me\/)?@?/, '');
    const a = document.createElement('a');
    a.href = `https://t.me/${name}`;
    a.textContent = `@${name}`;
    el.replaceChildren(a);
  } else {
    el.textContent = value;
  }
}

for (const el of document.querySelectorAll('[data-download]')) {
  const url = SITE[el.dataset.download];
  if (url) {
    const a = document.createElement('a');
    a.href = url;
    a.textContent = 'Скачать';
    const v = SITE[el.dataset.download + 'Version'];
    if (v) {
      const s = document.createElement('small');
      s.textContent = `Версия ${v}`;
      el.replaceChildren(s, a);
    } else {
      el.replaceChildren(a);
    }
  }
}
