export interface TicketView {
  roomLabel: string;
  category: string;
  urgency: 'normal' | 'urgent';
  createdAt: Date;
}

// Plain LINE Flex Message object (bubble). Buttons are postbacks whose data
// carries the assignment id, so the webhook can find the assignment later.
export function buildTicketCard(ticket: TicketView, assignmentId: string): Record<string, unknown> {
  const urgencyLabel = ticket.urgency === 'urgent' ? 'ด่วน' : 'ปกติ';
  return {
    type: 'flex',
    altText: `แจ้งปัญหาห้อง ${ticket.roomLabel}`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          { type: 'text', text: 'แจ้งปัญหาห้องเรียน', weight: 'bold', size: 'lg' },
          { type: 'text', text: `ห้อง ${ticket.roomLabel}`, wrap: true },
          { type: 'text', text: `ประเภท: ${ticket.category}`, wrap: true },
          { type: 'text', text: `ความเร่งด่วน: ${urgencyLabel}` },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'button',
            style: 'primary',
            action: {
              type: 'postback',
              label: 'รับงาน',
              data: `action=ACCEPT&aid=${assignmentId}`,
              displayText: 'รับงาน',
            },
          },
          // Two reasons, so a decline because of another room is kept apart from a plain one.
          declineButton(assignmentId, 'UNAVAILABLE_OTHER_ROOM', 'ไม่ว่าง (ดูห้องอื่น)'),
          declineButton(assignmentId, 'UNAVAILABLE_OTHER', 'ไม่ว่าง (อื่นๆ)'),
        ],
      },
    },
  };
}

function declineButton(assignmentId: string, reason: string, label: string): Record<string, unknown> {
  return {
    type: 'button',
    style: 'secondary',
    action: {
      type: 'postback',
      label,
      data: `action=DECLINE&aid=${assignmentId}&reason=${reason}`,
      displayText: label,
    },
  };
}

// Sent after accept: the buttons the staff member uses on site.
export function buildProgressCard(assignmentId: string): Record<string, unknown> {
  const button = (action: string, label: string) => ({
    type: 'button',
    style: action === 'DONE' ? 'primary' : 'secondary',
    action: { type: 'postback', label, data: `action=${action}&aid=${assignmentId}`, displayText: label },
  });
  return {
    type: 'flex',
    altText: 'อัปเดตสถานะงาน',
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [{ type: 'text', text: 'รับงานแล้ว เมื่อถึงห้องหรือเสร็จงาน กดปุ่มด้านล่าง', wrap: true }],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [button('ARRIVED', 'ถึงห้องแล้ว'), button('DONE', 'เสร็จ')],
      },
    },
  };
}
