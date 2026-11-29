const users = [
  { id: '100000000000000001', username: 'minh.ng', displayName: 'Minh', avatarUrl: null, bot: false },
  { id: '100000000000000002', username: 'linh.day', displayName: 'Linh', avatarUrl: null, bot: false },
  { id: '100000000000000003', username: 'nam.dev', displayName: 'Nam', avatarUrl: null, bot: false },
];

export const demoUser = { ...users[0], displayName: 'Tài khoản xem thử' };
export const demoGuilds = [
  { id: '110000000000000001', name: 'Góc nhỏ của tụi mình', iconUrl: null },
  { id: '110000000000000002', name: 'Dev & Chill', iconUrl: null },
];
export const demoChannels = {
  '110000000000000001': [
    { id: '120000000000000001', name: 'trò-chuyện', category: 'Mỗi ngày', topic: 'Một góc để kể chuyện, hỏi han và chia sẻ những điều nhỏ.' },
    { id: '120000000000000002', name: 'chia-sẻ', category: 'Mỗi ngày', topic: 'Có gì hay thì chia sẻ ở đây nhé.' },
    { id: '120000000000000003', name: 'thông-báo', category: 'Thông tin', topic: 'Những thông tin mới của server.' },
  ],
  '110000000000000002': [
    { id: '120000000000000004', name: 'general', category: 'Community', topic: 'Code một chút, trò chuyện một chút.' },
    { id: '120000000000000005', name: 'showcase', category: 'Community', topic: 'Khoe những thứ bạn vừa làm được.' },
  ],
};

const conversations = [
  [
    'Chào buổi sáng mọi người ☀️',
    'Hôm nay trời đẹp ghê, có ai đang ngồi cà phê không?',
    'Mình đang làm một trang đọc tin nhắn Discord nhỏ nhỏ.',
    'Kiểu chọn server, chọn kênh rồi đọc ngay trên web á?',
    'Đúng rồi! Gọn gàng, mở trên điện thoại cũng tiện.',
    'Thử đoạn code này xem:\n```js\nconst greeting = "Chào mọi người!";\nconsole.log(greeting);\n```',
    'Nhìn ổn đó. Có nút sao chép tin nhắn nữa thì tiện ✨',
    'Có luôn nha. Bấm **Copy** ở dưới mỗi tin là được.',
    'Phần tìm kiếm ở trên chỉ tìm trong những tin đã tải đúng không?',
    'Ừ, muốn tìm tin cũ hơn thì bấm “Tải tin cũ hơn” trước nhé.',
    'Đọc kiểu này dễ nhìn ghê, nhất là buổi tối 🌙',
    'Đây là dữ liệu mẫu để thử giao diện. Kết nối tài khoản để xem các kênh của bạn nhé!',
  ],
  ['Mọi người có bài nhạc nào hay không?', 'Mình đang nghe một playlist lofi 🎧', 'Để nhạc nhẹ, pha ly trà rồi đọc vài tin nhắn là hợp lý.', 'Có thể bật giao diện sáng bằng nút ở góc phải nữa đó.'],
  ['Chào mừng mọi người đến với góc nhỏ này 🌱', 'Hãy chọn một kênh ở bên trái để bắt đầu đọc tin nhắn.', 'Lịch gặp cuối tuần: 20:00 thứ Bảy. Hẹn gặp mọi người!'],
  ['Hello mọi người 👋', 'Hôm nay có ai làm dự án gì vui không?', 'Mình vừa làm xong một trang web nhỏ bằng JavaScript.', 'Không cần build hay cài thư viện, chạy `npm start` là được.'],
  ['Khoe góc làm việc hôm nay ☕', 'Dự án mới: trang đọc Discord với giao diện tối.', '**Đơn giản, dễ đọc và hợp với điện thoại.**'],
];

export function getDemoMessages(channelId) {
  const index = Number(channelId.slice(-1)) - 1;
  const items = conversations[index] || conversations[0];
  const base = new Date();
  base.setHours(10, 0, 0, 0);
  return items.map((content, i) => ({
    id: String(130000000000000000n + BigInt(index * 100 + i)),
    channelId,
    content,
    timestamp: new Date(base.getTime() + i * 3 * 60000).toISOString(),
    edited: i === 7,
    type: 0,
    author: users[i % users.length],
    mentions: [], attachments: [], embeds: [], stickers: [],
    reply: i === 7 ? { author: users[0], content: 'Có nút sao chép tin nhắn nữa thì tiện ✨' } : null,
  }));
}
