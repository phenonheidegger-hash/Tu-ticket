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
          {
            type: 'button',
            style: 'secondary',
            action: {
              type: 'postback',
              label: 'ไม่ว่าง',
              data: `action=DECLINE&aid=${assignmentId}`,
              displayText: 'ไม่ว่าง',
            },
          },
        ],
      },
    },
  };
}
