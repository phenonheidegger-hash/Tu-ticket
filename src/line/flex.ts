export interface TicketView {
  roomLabel: string;
  categoryLabel: string;
  // First symptom the reporter typed; null for tickets from before round 2.
  description: string | null;
  // The category's "what to bring" list.
  bring: string[];
  // Further reports merged into this ticket.
  extraNotes: number;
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
          { type: 'text', text: `หมวด: ${ticket.categoryLabel}`, wrap: true },
          ...(ticket.description
            ? [
                {
                  type: 'text',
                  text: `อาการ: ${ticket.description}${ticket.extraNotes > 0 ? ` (+ อีก ${ticket.extraNotes} รายการ)` : ''}`,
                  wrap: true,
                },
              ]
            : []),
          { type: 'text', text: `ความเร่งด่วน: ${urgencyLabel}` },
          ...(ticket.bring.length > 0
            ? [
                { type: 'text', text: 'สิ่งที่ต้องเตรียม', weight: 'bold', margin: 'md' },
                ...ticket.bring.map((item) => ({ type: 'text', text: `• ${item}`, wrap: true, size: 'sm' })),
              ]
            : []),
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
