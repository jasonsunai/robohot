import assert from 'node:assert/strict';
import test from 'node:test';
import { readConnector, astribotListingUrl } from '../backend/read.ts';

test('GitHub discovers repositories but stores only published releases', async () => {
  const calls: string[] = [];
  const items = await readConnector('github-robotics-topic', { read: async (url) => {
    calls.push(url);
    if (url.includes('/search/')) return { items: [{ full_name: 'lab/robot', updated_at: '2026-10-10' }, { full_name: 'lab/fork', fork: true }] };
    return [
      { id: 1, name: 'Robot 2', html_url: 'https://github.com/lab/robot/releases/tag/v2', published_at: '2026-10-09T08:00:00Z', draft: false },
      { id: 2, name: 'Draft', html_url: 'https://github.com/lab/robot/releases/tag/draft', published_at: '2026-10-10T08:00:00Z', draft: true },
      { id: 3, name: 'No date', html_url: 'https://github.com/lab/robot/releases/tag/v3', updated_at: '2026-10-10T08:00:00Z' },
      { id: 4, name: 'Foreign link', html_url: 'https://example.com/releases/v4', published_at: '2026-10-10T08:00:00Z' },
    ];
  } });
  assert.equal(calls.length, 2);
  assert.deepEqual(items.map(i => [i.title, i.url, i.publishedAt?.toISOString()]), [['lab/robot: Robot 2', 'https://github.com/lab/robot/releases/tag/v2', '2026-10-09T08:00:00.000Z']]);
});

test('a release endpoint failure is an error, not a successful empty source', async () => {
  await assert.rejects(readConnector('open-robotics-github', { read: async url => {
    if (url.includes('/orgs/')) return [{ full_name: 'osrf/project' }];
    throw new Error('HTTP 403 rate limit');
  } }), /rate limit/);
  await assert.rejects(readConnector('unregistered'), /No connector/);
});

test('Astribot uses released publication time and original link without persisting signed image URLs', async () => {
  const when = Date.parse('2026-10-09T08:00:00Z');
  const items = await readConnector('astribot', { now: when, read: async url => {
    assert.equal(new URL(url).searchParams.get('ti'), String(when / 1000));
    assert.match(new URL(url).searchParams.get('sign')!, /^[a-f0-9]{32}$/);
    return { data: { items: [
      { newsId: 'n1', newsTitle: 'Robot update', state: 'RELEASE', releaseTime: when, updatedAt: when + 100000, appJumpUrl: 'https://mp.weixin.qq.com/s/original', coverPresignUrl: 'signed-url' },
      { newsId: 'n2', newsTitle: 'Unpublished', state: 'DRAFT', releaseTime: when },
    ] } };
  } });
  assert.equal(items.length, 1);
  assert.equal(items[0]!.publishedAt?.getTime(), when);
  assert.equal(items[0]!.url, 'https://mp.weixin.qq.com/s/original');
  assert.deepEqual(items[0]!.raw, { externalId: 'n1' });
  assert.notEqual(astribotListingUrl(when), astribotListingUrl(when + 1000));
});

test('Guyue sends the public list form and uses release date in Beijing time', async () => {
  const items = await readConnector('guyuehome', { read: async (url, headers, body) => {
    assert.equal(url, 'https://www.guyuehome.com/api/article/list');
    assert.equal(headers?.['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(new URLSearchParams(body).get('sortType'), '2');
    return { code: 0, data: [{ articleId: '123', articleTitle: 'Robot tutorial', releaseDate: '2026/10/09 22:24', updateDate: '2026/10/10 23:00', createOperator: 'private-member', articleAbstract: 'Summary' }] };
  } });
  assert.equal(items[0]!.publishedAt?.toISOString(), '2026-10-09T14:24:00.000Z');
  assert.equal(items[0]!.url, 'https://www.guyuehome.com/detail?id=123');
  assert.deepEqual(items[0]!.raw, { externalId: '123' });
  await assert.rejects(readConnector('guyuehome', { read: async () => ({ code: -11 }) }), /rejected/);
});

test('lab papers must be linked by the official lab and have a published date', async () => {
  const calls: string[] = [];
  const items = await readConnector('pku-epic-lab', { readText: async url => {
    calls.push(url);
    if (url.startsWith('https://pku-epic.github.io/')) return '<a href="https://arxiv.org/pdf/2609.05927.pdf">Paper</a><a href="https://arxiv.org/abs/2609.05927">same paper</a><a href="https://elsewhere.com/2609.00001">Other</a>';
    assert.equal(new URL(url).searchParams.get('id_list'), '2609.05927');
    return '<feed><entry><id>http://arxiv.org/abs/2609.05927v1</id><title>Robot\n paper</title><published>2026-09-08T10:00:00Z</published><updated>2026-10-09T10:00:00Z</updated><summary>Summary</summary></entry><entry><id>http://arxiv.org/abs/2609.00001v1</id><title>Foreign</title><published>2026-09-09T10:00:00Z</published></entry></feed>';
  } });
  assert.equal(calls.length, 2);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.title, 'Robot paper');
  assert.equal(items[0]!.publishedAt?.toISOString(), '2026-09-08T10:00:00.000Z');
  assert.equal(items[0]!.url, 'https://arxiv.org/abs/2609.05927');
  await assert.rejects(readConnector('berkeley-autolab', { readText: async () => '<html>No papers</html>' }), /no arXiv/);
});

test('Fourier maps official article and external-link cards using the displayed publication date', async () => {
  const items = await readConnector('fourier-intelligence', { read: async () => ({ success: true, data: { content: [
    { id: 1, title: 'Robot release', publishDate: '2026-10-09', contentType: 1 },
    { id: 2, title: 'Official announcement', createTime: '2026-10-09 12:00:00', contentType: 2, profile: 'https://mp.weixin.qq.com/s/robot' },
  ] } }) });
  assert.equal(items[0]!.url, 'https://www.fftai.com/fourier/article/1');
  assert.equal(items[1]!.url, 'https://mp.weixin.qq.com/s/robot');
  assert.equal(items[1]!.publishedAt?.toISOString(), '2026-10-09T04:00:00.000Z');
});

test('Bilibili signs the official account query and rejects a risk challenge as a failure', async () => {
  const nav = { data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } };
  const items = await readConnector('unitree-wechat-bilibili', { now: 1791619200000, read: async (url, headers) => {
    if (url.endsWith('/nav')) return nav;
    const query = new URL(url).searchParams;
    assert.equal(query.get('mid'), '521974986');
    assert.equal(query.get('order'), 'pubdate');
    assert.equal(query.get('wts'), '1791619200');
    assert.match(query.get('w_rid')!, /^[a-f0-9]{32}$/);
    assert.equal(headers?.Referer, 'https://space.bilibili.com/521974986');
    return { code: 0, data: { list: { vlist: [{ bvid: 'BV1Test123', title: 'Robot demo', created: 1791532800, description: 'Official demonstration', author: 'Official account' }] } } };
  } });
  assert.equal(items[0]!.url, 'https://www.bilibili.com/video/BV1Test123');
  assert.equal(items[0]!.bodyStatus, 'none');
  assert.equal(items[0]!.publishedAt?.getTime(), 1791532800000);
  await assert.rejects(readConnector('unitree-wechat-bilibili', { read: async url => url.endsWith('/nav') ? nav : { code: -352, message: '风控校验失败' } }), /-352/);
});
