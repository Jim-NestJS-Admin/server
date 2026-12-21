// 仅在站点服务端导入。每个专用会员站绑定一份可信配置，不接收浏览器指定的上游、站点或密钥。
export type HelpSite = Readonly<{
  api: string;
  tenant: string;
  entry: string;
  origin: string;
  cmsToken: string;
}>;
export async function privateHelp(
  site: HelpSite,
  authorization: string,
  locale: string,
  mediaId?: string,
) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const deny = (status: number) => new Response(null, { status, headers });
  if (!/^Bearer \S+$/.test(authorization)) return deny(401);
  if (
    !['zh', 'en'].includes(locale) ||
    (mediaId !== undefined && !/^[1-9]\d{0,19}$/.test(mediaId))
  )
    return deny(404);
  const policy = { redirect: 'error', cache: 'no-store' } as const;
  const me = await fetch(site.api + '/web/member/me/info', {
    ...policy,
    method: 'POST',
    body: '{}',
    headers: {
      Authorization: authorization,
      Origin: site.origin,
      'X-Member-Tenant': site.tenant,
      'X-Member-Client': site.entry,
      'X-Member-Channel': 'web',
      'Content-Type': 'application/json',
    },
  });
  if (!me.ok || !(await me.json()).data?.id) return deny(401);
  const path = '/open/v1/' + site.entry + '/' + locale + '/contents/help';
  const res = await fetch(
    site.api + path + (mediaId ? '/media/' + mediaId : ''),
    {
      ...policy,
      headers: { Authorization: 'Bearer ' + site.cmsToken },
    },
  );
  if (!res.ok) return deny(404);
  if (mediaId) {
    // 只提供案例需要的 PNG，不把上游的响应头、Cookie 或跳转交给浏览器。
    if (res.headers.get('content-type')?.split(';')[0] !== 'image/png')
      return deny(404);
    return new Response(res.body, {
      headers: { ...headers, 'Content-Type': 'image/png' },
    });
  }
  const { data } = await res.json();
  return Response.json(
    {
      title: data.title,
      body: data.body,
      locale: data.locale,
      media: data.media.map(
        ({ id }: { id: string }) => '/private/help/' + locale + '/media/' + id,
      ),
    },
    { headers },
  );
}
