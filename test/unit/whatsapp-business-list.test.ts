// Importing the service needs a generated Prisma client (npm run db:generate).
import '@api/server.module';

import { SendListDto } from '@api/dto/sendMessage.dto';
import { BusinessStartupService } from '@api/integrations/channel/meta/whatsapp.business.service';
import { expect, it, vi } from 'vitest';

type SentList = { interactive: { action: { sections: { rows: unknown[] }[] } } };

it('accepts list rows without a description', async () => {
  const post = vi.fn(async (payload: SentList) => {
    throw new Error('stop before network', { cause: payload });
  });
  const service = Object.assign(Object.create(BusinessStartupService.prototype) as BusinessStartupService, {
    logger: { verbose: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    configService: { get: () => ({}) },
    post,
  });
  const rows = [
    { title: 'One', rowId: 'one' },
    { title: 'Two', rowId: 'two', description: 'Second' },
  ];
  await expect(
    service.listMessage({
      number: '5511900000000',
      title: 'Menu',
      sections: [{ title: 'Options', rows }],
    } as SendListDto),
  ).rejects.toBeDefined();
  const sent = post.mock.calls[0][0].interactive.action.sections[0].rows;
  expect(JSON.parse(JSON.stringify(sent))).toEqual([
    { title: 'One', id: 'one' },
    { title: 'Two', id: 'two', description: 'Second' },
  ]);
});
