require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Telegraf, Markup } = require('telegraf');

const BOT_TOKEN = process.env.BOT_TOKEN || '9251545112:AAHLPWWDdsfr88-m1biUZEurlsBqErlsa';
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
const DATA_PATH = path.join(__dirname, 'accounts.json');
const HOLD_DURATION_MS = 10 * 60 * 1000;

const BANK_INFO = {
  bankName: 'VietCapital Bank (BVBank)',
  bin: '970454',
  accountNumber: '0123456789',
  accountHolder: 'NGUYEN VAN A',
};

const CARD_PROVIDERS = ['Viettel', 'Mobiphone', 'Vinaphone', 'Garena', 'Zing'];

if (!BOT_TOKEN) {
  console.error('LỖI: Thiếu BOT_TOKEN.');
  process.exit(1);
}

const DEFAULT_ACCOUNTS = [
  {
    id: 'FF01',
    title: 'Acc Free Fire 01 - Nick trắng thông tin',
    price: 120000,
    note: 'Sẵn sàng đổi thông tin',
    secret: '',
    status: 'available',
    reservedBy: null,
    reservedAt: null,
    payment: null,
  },
  {
    id: 'RBX01',
    title: 'Acc Roblox 01 - Có sẵn tài nguyên',
    price: 85000,
    note: 'Vào game ngay',
    secret: '',
    status: 'available',
    reservedBy: null,
    reservedAt: null,
    payment: null,
  },
];

const helpRequests = new Map();
const pendingCardInput = new Map();

function loadAccounts() {
  if (!fs.existsSync(DATA_PATH)) {
    fs.writeFileSync(DATA_PATH, JSON.stringify(DEFAULT_ACCOUNTS, null, 2), 'utf8');
    return [...DEFAULT_ACCOUNTS];
  }
  return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
}

function saveAccounts(accounts) {
  fs.writeFileSync(DATA_PATH, JSON.stringify(accounts, null, 2), 'utf8');
}

function formatMoney(amount) {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

function isAdmin(ctx) {
  return Boolean(ADMIN_ID) && ctx.from && ctx.from.id === ADMIN_ID;
}

function parseAccIdFromCommand(text, cmdName) {
  return (text || '')
    .replace(new RegExp(`^\\/${cmdName}(?:@\\w+)?\\s*`, 'i'), '')
    .trim()
    .toUpperCase();
}

function buildVietQrUrl({ bin, accountNumber, amount, addInfo, accountName }) {
  const params = new URLSearchParams({
    amount: String(amount),
    addInfo,
    accountName,
  });
  return `https://img.vietqr.io/image/${bin}-${accountNumber}-compact2.png?${params.toString()}`;
}

function releaseExpiredReservations() {
  const accounts = loadAccounts();
  const now = Date.now();
  let changed = false;

  for (const acc of accounts) {
    if (acc.status === 'reserved' && acc.reservedAt && now - acc.reservedAt > HOLD_DURATION_MS) {
      if (acc.reservedBy) {
        pendingCardInput.delete(acc.reservedBy);
      }
      acc.status = 'available';
      acc.reservedBy = null;
      acc.reservedAt = null;
      acc.payment = null;
      changed = true;
    }
  }

  if (changed) saveAccounts(accounts);
}

const bot = new Telegraf(BOT_TOKEN);

bot.catch((err, ctx) => {
  console.error(`[Lỗi tại ${ctx.updateType}]`, err);
});

function renderShopMessage(accounts, includeCustomerCommands = false) {
  const available = accounts.filter((a) => a.status === 'available');
  const lines = ['✨ *Acc mới về quý khách có mua ko ạ!* ✨\n'];

  if (available.length === 0) {
    lines.push('Hiện tại đã hết tài khoản khả dụng. Vui lòng quay lại sau.');
    if (includeCustomerCommands) {
      lines.push(
        '\n📌 *DANH SÁCH LỆNH KHÁCH HÀNG:*\n' +
          '• `/start` — Mở lại giao diện chào & shop\n' +
          '• `/shop` — Xem danh sách tài khoản còn hàng\n' +
          '• `/adminhelp` — Gửi yêu cầu hỗ trợ tới admin\n' +
          '• `/myid` — Xem ID Telegram của bạn'
      );
    }
    return {
      text: lines.join('\n'),
      keyboard: Markup.inlineKeyboard([]),
    };
  }

  lines.push('🛒 *DANH SÁCH TÀI KHOẢN CÒN HÀNG:*\n');
  const buttons = [];

  for (const acc of available) {
    lines.push(`• *${acc.id}* — ${acc.title}\n  Giá: *${formatMoney(acc.price)}* | ${acc.note}`);
    buttons.push([
      Markup.button.callback(`Giữ mua ${acc.id} (${formatMoney(acc.price)})`, `BUY_${acc.id}`),
    ]);
  }

  if (includeCustomerCommands) {
    lines.push(
      '\n📌 *DANH SÁCH LỆNH KHÁCH HÀNG:*\n' +
        '• `/start` — Mở lại giao diện chào & shop\n' +
        '• `/shop` — Xem danh sách tài khoản còn hàng\n' +
        '• `/adminhelp` — Gửi yêu cầu hỗ trợ tới admin\n' +
        '• `/myid` — Xem ID Telegram của bạn'
    );
  }

  return { text: lines.join('\n'), keyboard: Markup.inlineKeyboard(buttons) };
}

async function completeOrder(ctx, accId) {
  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);
  if (!target) {
    return ctx.reply(`Không tìm thấy mã *${accId}*.`, { parse_mode: 'Markdown' });
  }

  const buyerId = target.reservedBy;
  if (buyerId) {
    pendingCardInput.delete(buyerId);
  }

  target.status = 'sold';
  target.reservedBy = null;
  target.reservedAt = null;
  saveAccounts(accounts);

  await ctx.reply(`Đã hoàn tất giao dịch và đánh dấu *${target.id}* là ĐÃ BÁN.`, {
    parse_mode: 'Markdown',
  });

  if (buyerId) {
    try {
      await bot.telegram.sendMessage(
        buyerId,
        `✅ Đơn *${target.id}* (${target.title}) đã được xác nhận thanh toán. Bot tiến hành giao tài khoản cho bạn.`,
        { parse_mode: 'Markdown' }
      );

      if (target.secret) {
        await bot.telegram.sendMessage(
          buyerId,
          `🔐 Thông tin tài khoản *${target.id}*:\n\`${target.secret}\``,
          { parse_mode: 'Markdown' }
        );
      } else {
        await bot.telegram.sendMessage(
          buyerId,
          `📦 Tài khoản *${target.id}* chưa có thông tin tự động trong hệ thống, admin sẽ gửi trực tiếp cho bạn ngay.`
        );
      }
    } catch (err) {
      console.error('Lỗi gửi thông tin giao acc cho khách:', err.message);
    }
  }
}

bot.start((ctx) => {
  releaseExpiredReservations();
  const showCustomerCommands = !isAdmin(ctx);
  const { text, keyboard } = renderShopMessage(loadAccounts(), showCustomerCommands);
  return ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
});

bot.command('shop', (ctx) => {
  releaseExpiredReservations();
  const { text, keyboard } = renderShopMessage(loadAccounts(), false);
  return ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
});

bot.command('myid', (ctx) => {
  return ctx.reply(`ID Telegram của bạn là: \`${ctx.from.id}\``, { parse_mode: 'Markdown' });
});

bot.action(/^BUY_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  releaseExpiredReservations();

  const accId = (ctx.match[1] || '').trim().toUpperCase();
  const buyerId = ctx.from.id;
  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);

  if (!target) return ctx.reply('Không tìm thấy mã tài khoản này.');
  if (target.status !== 'available') {
    return ctx.reply(`Tài khoản *${target.id}* hiện không còn khả dụng.`, { parse_mode: 'Markdown' });
  }

  target.status = 'reserved';
  target.reservedBy = buyerId;
  target.reservedAt = Date.now();
  target.payment = null;
  saveAccounts(accounts);

  await ctx.reply(
    `Bạn đã giữ tạm *${target.id}* (${target.title}) trong 10 phút.\n` +
      `Số tiền: *${formatMoney(target.price)}*\n\n` +
      `Vui lòng chọn phương thức thanh toán bên dưới:`,
    {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('🏦 Ngân hàng', `PAY_BANK_${target.id}`),
          Markup.button.callback('💳 Thẻ cào', `PAY_CARD_${target.id}`),
        ],
      ]),
    }
  );
});

bot.action(/^PAY_BANK_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  releaseExpiredReservations();

  const accId = (ctx.match[1] || '').trim().toUpperCase();
  const buyerId = ctx.from.id;
  const buyerTag = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || 'Khách';
  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);

  if (!target) {
    return ctx.reply(`Không tìm thấy mã tài khoản *${accId}*.`, { parse_mode: 'Markdown' });
  }
  if (target.status !== 'reserved' || target.reservedBy !== buyerId) {
    return ctx.reply(
      `Đơn giữ *${target.id}* không còn hiệu lực. Vui lòng bấm giữ lại từ danh sách shop.`,
      { parse_mode: 'Markdown' }
    );
  }

  pendingCardInput.delete(buyerId);
  const transferContent = `${target.id} ${buyerId}`;
  target.payment = {
    method: 'Ngân hàng',
    bankName: BANK_INFO.bankName,
    bin: BANK_INFO.bin,
    accountNumber: BANK_INFO.accountNumber,
    accountHolder: BANK_INFO.accountHolder,
    transferContent,
    updatedAt: Date.now(),
  };
  saveAccounts(accounts);

  const bankCaption =
    `🏦 *THANH TOÁN NGÂN HÀNG — ĐƠN ${target.id}*\n` +
    `• Ngân hàng: *${BANK_INFO.bankName}* (BIN: \`${BANK_INFO.bin}\`)\n` +
    `• Số tài khoản: \`${BANK_INFO.accountNumber}\`\n` +
    `• Chủ tài khoản: *${BANK_INFO.accountHolder}*\n` +
    `• Số tiền: *${formatMoney(target.price)}*\n` +
    `• Nội dung chuyển khoản: \`${transferContent}\`\n\n` +
    `Quét mã QR hoặc chuyển khoản đúng nội dung rồi đợi admin đối chiếu và xác nhận giao acc.`;

  const qrUrl = buildVietQrUrl({
    bin: BANK_INFO.bin,
    accountNumber: BANK_INFO.accountNumber,
    amount: target.price,
    addInfo: transferContent,
    accountName: BANK_INFO.accountHolder,
  });

  try {
    await ctx.replyWithPhoto(
      { url: qrUrl },
      {
        caption: bankCaption,
        parse_mode: 'Markdown',
      }
    );
  } catch (err) {
    console.error('Lỗi gửi ảnh QR, chuyển sang gửi text:', err.message);
    await ctx.reply(bankCaption, { parse_mode: 'Markdown' });
  }

  if (ADMIN_ID) {
    try {
      await bot.telegram.sendMessage(
        ADMIN_ID,
        `🔔 *ĐƠN CHỜ ĐỐI CHIẾU (NGÂN HÀNG)*\n` +
          `• Mã acc: *${target.id}* (${target.title})\n` +
          `• Giá: *${formatMoney(target.price)}*\n` +
          `• Khách: ${buyerTag} (\`${buyerId}\`)\n` +
          `• Phương thức: *Ngân hàng* (${BANK_INFO.bankName} - BIN \`${BANK_INFO.bin}\` - STK \`${BANK_INFO.accountNumber}\`)\n` +
          `• Nội dung CK: \`${transferContent}\`\n\n` +
          `Đối chiếu xong gõ: \`/hoanthanh ${target.id}\`\n` +
          `Hủy đơn: \`/cancel ${target.id}\``,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('Lỗi gửi đơn ngân hàng cho admin:', err.message);
    }
  }
});

bot.action(/^PAY_CARD_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  releaseExpiredReservations();

  const accId = (ctx.match[1] || '').trim().toUpperCase();
  const buyerId = ctx.from.id;
  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);

  if (!target) {
    return ctx.reply(`Không tìm thấy mã tài khoản *${accId}*.`, { parse_mode: 'Markdown' });
  }
  if (target.status !== 'reserved' || target.reservedBy !== buyerId) {
    return ctx.reply(
      `Đơn giữ *${target.id}* không còn hiệu lực. Vui lòng bấm giữ lại từ danh sách shop.`,
      { parse_mode: 'Markdown' }
    );
  }

  const providerButtons = CARD_PROVIDERS.map((provider) =>
    Markup.button.callback(provider, `CARD_PROV_${target.id}_${provider}`)
  );

  await ctx.reply(
    `💳 *THANH TOÁN THẺ CÀO — ĐƠN ${target.id} (${formatMoney(target.price)})*\n` +
      `Vui lòng chọn nhà mạng bên dưới:`,
    {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        providerButtons.slice(0, 3),
        providerButtons.slice(3),
      ]),
    }
  );
});

bot.action(/^CARD_PROV_(.+)_([^_]+)$/, async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  releaseExpiredReservations();

  const accId = (ctx.match[1] || '').trim().toUpperCase();
  const provider = (ctx.match[2] || '').trim();
  const buyerId = ctx.from.id;
  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);

  if (!target) {
    return ctx.reply(`Không tìm thấy mã tài khoản *${accId}*.`, { parse_mode: 'Markdown' });
  }
  if (target.status !== 'reserved' || target.reservedBy !== buyerId) {
    return ctx.reply(
      `Đơn giữ *${target.id}* không còn hiệu lực. Vui lòng bấm giữ lại từ danh sách shop.`,
      { parse_mode: 'Markdown' }
    );
  }

  pendingCardInput.set(buyerId, { accId: target.id, provider });

  await ctx.reply(
    `Bạn đã chọn nhà mạng *${provider}* cho đơn *${target.id}* (${formatMoney(target.price)}).\n\n` +
      `Hãy nhập *Serial* và *Mã thẻ* theo cú pháp:\n` +
      `\`serial | mã thẻ\`\n` +
      `Ví dụ: \`100023456789 | 41239876543210\``,
    { parse_mode: 'Markdown' }
  );
});

bot.command('hoanthanh', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');
  const accId = parseAccIdFromCommand(ctx.message.text, 'hoanthanh');
  if (!accId) return ctx.reply('Cú pháp đúng: /hoanthanh FF01');
  return completeOrder(ctx, accId);
});

bot.command('confirm', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');
  const accId = parseAccIdFromCommand(ctx.message.text, 'confirm');
  if (!accId) return ctx.reply('Cú pháp đúng: /confirm FF01');
  return completeOrder(ctx, accId);
});

bot.command('adminhelp', async (ctx) => {
  const userId = ctx.from.id;
  const userName = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || 'Khách';

  helpRequests.set(userId, {
    userId,
    userName,
    status: 'pending',
    createdAt: Date.now(),
  });

  await ctx.reply('Đã gửi yêu cầu hỗ trợ tới admin, vui lòng đợi phản hồi.');

  if (ADMIN_ID) {
    await bot.telegram.sendMessage(
      ADMIN_ID,
      `admin ơi có yêu cầu giúp đỡ [${userName}] [${userId}]\n` +
        `/chapnhan => đồng ý\n` +
        `/tuchoi => từ chối`
    );
  }
});

bot.command('chapnhan', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');

  const args = ctx.message.text.trim().split(/\s+/);
  let targetId = args[1] ? Number(args[1]) : null;

  if (!targetId) {
    for (const [id, req] of helpRequests.entries()) {
      if (req.status === 'pending') {
        targetId = id;
      }
    }
  }

  if (!targetId || !helpRequests.has(targetId)) {
    return ctx.reply('Hiện không có yêu cầu giúp đỡ nào đang chờ.');
  }

  const req = helpRequests.get(targetId);
  req.status = 'active';

  await bot.telegram.sendMessage(ADMIN_ID, 'đã xác nhận');
  await bot.telegram.sendMessage(targetId, 'đợi admin phản hồi');
});

bot.command('tuchoi', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');

  const args = ctx.message.text.trim().split(/\s+/);
  let targetId = args[1] ? Number(args[1]) : null;

  if (!targetId) {
    for (const [id, req] of helpRequests.entries()) {
      if (req.status === 'pending') {
        targetId = id;
      }
    }
  }

  if (!targetId || !helpRequests.has(targetId)) {
    return ctx.reply('Hiện không có yêu cầu giúp đỡ nào đang chờ.');
  }

  helpRequests.delete(targetId);

  await ctx.reply(`Đã từ chối yêu cầu của [${targetId}].`);
  await bot.telegram.sendMessage(
    targetId,
    'Admin hiện từ chối yêu cầu hỗ trợ, bạn vui lòng thử lại sau nhé.'
  );
});

bot.command('listall', (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');
  releaseExpiredReservations();
  const accounts = loadAccounts();
  if (accounts.length === 0) return ctx.reply('Kho tài khoản đang trống.');

  const lines = accounts.map(
    (a) => `• *${a.id}* (${a.status}) — ${a.title} — *${formatMoney(a.price)}*`
  );
  return ctx.reply(lines.join('\n'), { parse_mode: 'Markdown' });
});

bot.command('addacc', (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');

  const raw = ctx.message.text.replace(/^\/addacc\s*/i, '').trim();
  const parts = raw.split('|').map((s) => s.trim());
  const [rawId, title, rawPrice, note, secret] = parts;

  const id = (rawId || '').toUpperCase();
  const price = Number(String(rawPrice || '').replace(/[^\d]/g, ''));

  if (!id || !title || !price) {
    return ctx.reply(
      'Cú pháp: `/addacc FF02 | Acc FF VIP | 150000 | Trắng thông tin | user:pass`',
      { parse_mode: 'Markdown' }
    );
  }

  const accounts = loadAccounts();
  if (accounts.some((a) => a.id.toUpperCase() === id)) {
    return ctx.reply(`Mã *${id}* đã tồn tại.`, { parse_mode: 'Markdown' });
  }

  accounts.push({
    id,
    title,
    price,
    note: note || 'Sẵn sàng giao dịch',
    secret: secret || '',
    status: 'available',
    reservedBy: null,
    reservedAt: null,
    payment: null,
  });
  saveAccounts(accounts);

  return ctx.reply(`Đã thêm acc *${id}* (${title} - ${formatMoney(price)}).`, {
    parse_mode: 'Markdown',
  });
});

bot.command('cancel', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');
  const accId = parseAccIdFromCommand(ctx.message.text, 'cancel');
  if (!accId) return ctx.reply('Cú pháp đúng: /cancel FF01');

  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);
  if (!target) return ctx.reply(`Không tìm thấy mã *${accId}*.`, { parse_mode: 'Markdown' });

  if (target.reservedBy) {
    pendingCardInput.delete(target.reservedBy);
  }
  target.status = 'available';
  target.reservedBy = null;
  target.reservedAt = null;
  target.payment = null;
  saveAccounts(accounts);

  return ctx.reply(`Đã hủy giữ chỗ và mở bán lại *${target.id}*.`, { parse_mode: 'Markdown' });
});

bot.command('reopen', (ctx) => {
  if (!isAdmin(ctx)) return ctx.reply('Bạn không có quyền sử dụng lệnh này.');
  const accId = parseAccIdFromCommand(ctx.message.text, 'reopen');
  if (!accId) return ctx.reply('Cú pháp đúng: /reopen FF01');

  const accounts = loadAccounts();
  const target = accounts.find((a) => a.id.toUpperCase() === accId);
  if (!target) return ctx.reply(`Không tìm thấy mã *${accId}*.`, { parse_mode: 'Markdown' });

  target.status = 'available';
  target.reservedBy = null;
  target.reservedAt = null;
  target.payment = null;
  saveAccounts(accounts);

  return ctx.reply(`Đã mở bán lại *${target.id}*.`, { parse_mode: 'Markdown' });
});

bot.on('text', async (ctx) => {
  const text = (ctx.message.text || '').trim();
  if (text.startsWith('/')) {
    if (isAdmin(ctx)) {
      const match = text.match(/^\/(\d+)\s+([\s\S]+)$/);
      if (match) {
        const targetUserId = Number(match[1]);
        const replyContent = match[2].trim();
        await bot.telegram.sendMessage(targetUserId, `💬 Admin: ${replyContent}`);
        return ctx.reply(`Đã gửi tới [${targetUserId}].`);
      }
    }
    return;
  }

  const senderId = ctx.from.id;
  if (isAdmin(ctx)) return;

  if (pendingCardInput.has(senderId)) {
    const cardState = pendingCardInput.get(senderId);
    const parts = text.split('|').map((s) => s.trim());
    const serial = parts[0] || '';
    const pin = parts[1] || '';

    if (!serial || !pin) {
      return ctx.reply(
        'Sai định dạng. Vui lòng nhập đúng: `serial | mã thẻ`\nVí dụ: `100023456789 | 41239876543210`',
        { parse_mode: 'Markdown' }
      );
    }

    releaseExpiredReservations();
    const accounts = loadAccounts();
    const target = accounts.find((a) => a.id.toUpperCase() === cardState.accId);
    const buyerTag = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || 'Khách';

    if (!target || target.status !== 'reserved' || target.reservedBy !== senderId) {
      pendingCardInput.delete(senderId);
      return ctx.reply('Đơn giữ chỗ đã hết hạn hoặc không còn hiệu lực.');
    }

    target.payment = {
      method: 'Thẻ cào',
      provider: cardState.provider,
      serial,
      pin,
      updatedAt: Date.now(),
    };
    saveAccounts(accounts);
    pendingCardInput.delete(senderId);

    await ctx.reply(
      `✅ Đã nhận thông tin thẻ *${cardState.provider}* cho đơn *${target.id}*.\n` +
        `Vui lòng đợi admin đối chiếu thẻ và xác nhận giao acc.`,
      { parse_mode: 'Markdown' }
    );

    if (ADMIN_ID) {
      await bot.telegram.sendMessage(
        ADMIN_ID,
        `💳 *ĐƠN CHỜ ĐỐI CHIẾU (THẺ CÀO)*\n` +
          `• Mã acc: *${target.id}* (${target.title})\n` +
          `• Giá: *${formatMoney(target.price)}*\n` +
          `• Khách: ${buyerTag} (\`${senderId}\`)\n` +
          `• Phương thức: *Thẻ cào* — Nhà mạng: *${cardState.provider}*\n` +
          `• Serial: \`${serial}\`\n` +
          `• Mã thẻ: \`${pin}\`\n\n` +
          `Đối chiếu xong gõ: \`/hoanthanh ${target.id}\`\n` +
          `Hủy đơn: \`/cancel ${target.id}\``,
        { parse_mode: 'Markdown' }
      );
    }
    return;
  }

  const req = helpRequests.get(senderId);
  if (req && req.status === 'active') {
    await ctx.reply('đợi admin phản hồi');
    if (ADMIN_ID) {
      await bot.telegram.sendMessage(
        ADMIN_ID,
        `📩 Tin từ [${req.userName}] [${senderId}]: ${text}\nTrả lời: /${senderId} <nội dung>`
      );
    }
  }
});

setInterval(releaseExpiredReservations, 60 * 1000);

bot.launch()
  .then(() => console.log('Bot đang chạy...'))
  .catch((err) => console.error('Lỗi khởi động bot:', err));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
