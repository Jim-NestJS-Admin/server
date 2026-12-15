<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

definePageMeta({ alias: ['/member/wechat/callback'] });
const { memberTenant, memberClient } = useRuntimeConfig().public;
const headers = {
  'X-Member-Tenant': String(memberTenant),
  'X-Member-Client': String(memberClient),
};
const phone = ref(''),
  code = ref(''),
  consent = ref(false),
  busy = ref(false),
  error = ref('');
const allowWechat = ref(false),
  signup = ref(false),
  sent = ref(false),
  pending = ref('');
const profile = ref<{ nickname: string; phone: string; locale: string }>();
const stateKey = 'wx:' + memberTenant + ':' + memberClient;
let access = '';
type Login = { accessToken: string } | { requiresPhone: true; binding: string };

async function call<T>(path: string, body: Record<string, unknown> = {}) {
  const result = await $fetch<{ data: T }>('/web/member/' + path, {
    method: 'POST',
    retry: 0,
    body,
    credentials: 'same-origin',
    headers: access
      ? { ...headers, Authorization: 'Bearer ' + access }
      : headers,
  });
  return result.data;
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await fn();
  } catch {
    error.value = '操作失败，请检查输入或重新登录。';
  } finally {
    busy.value = false;
  }
}
async function accept(result: Login) {
  if ('binding' in result) {
    pending.value = result.binding;
    return;
  }
  access = result.accessToken;
  code.value = phone.value = pending.value = '';
  consent.value = sent.value = false;
  profile.value = await call('me/info');
}
async function send() {
  const body = {
    phone: phone.value,
    binding: pending.value || undefined,
    locale: 'zh-CN',
  };
  const challenge = await call<Challenge>('auth/challenge', body);
  const solution = await solveChallenge({ challenge, deriveKey });
  if (!solution) throw new Error();
  await call('auth/sms', {
    ...body,
    proof: btoa(JSON.stringify({ challenge, solution })),
  });
  sent.value = true;
}
async function login() {
  await accept(
    await call<Login>('auth/login', {
      phone: phone.value,
      code: code.value,
      locale: 'zh-CN',
      consent: consent.value,
      binding: pending.value || undefined,
    }),
  );
}
async function wechat() {
  const { state, url } = await call<{ state: string; url: string }>(
    'auth/wechat/start',
  );
  sessionStorage.setItem(stateKey, state);
  location.assign(url);
}
async function logout() {
  await call('me/logout');
  access = '';
  profile.value = undefined;
}
onMounted(() =>
  run(async () => {
    const query = new URLSearchParams(location.search);
    const callback = location.pathname === '/member/wechat/callback';
    if (callback) history.replaceState(null, '', '/member');
    const opts = await call<{ wechat: boolean; signup: boolean }>(
      'auth/options',
    );
    allowWechat.value = opts.wechat;
    signup.value = opts.signup;
    if (callback) {
      const expected = sessionStorage.getItem(stateKey);
      sessionStorage.removeItem(stateKey);
      if (!expected || expected !== query.get('state') || !query.get('code'))
        throw new Error();
      await accept(
        await call<Login>('auth/wechat', {
          state: expected,
          code: query.get('code'),
        }),
      );
    } else {
      try {
        await accept(await call<Login>('auth/refresh'));
      } catch {
        access = '';
      }
    }
  }),
);
</script>
<template>
  <main>
    <h1>会员中心</h1>
    <p v-if="error" role="alert">{{ error }}</p>
    <section v-if="profile">
      <h2>{{ profile.nickname }}</h2>
      <p>{{ profile.phone }} · {{ profile.locale }}</p>
      <button :disabled="busy" @click="run(logout)">退出登录</button>
    </section>
    <form v-else @submit.prevent="run(login)">
      <fieldset :disabled="busy">
        <legend>
          {{ pending ? '首次微信登录，请验证手机号' : '手机登录' }}
        </legend>
        <label
          >国际区号及手机号<input
            v-model.trim="phone"
            required
            type="tel"
            autocomplete="tel"
            @input="
              sent = false;
              code = '';
            "
        /></label>
        <button type="button" :disabled="!phone" @click="run(send)">
          {{ sent ? '重新发送' : '获取验证码' }}
        </button>
        <label
          >短信验证码<input
            v-model.trim="code"
            autocomplete="one-time-code"
            inputmode="numeric"
            pattern="[0-9]{6}"
            required
        /></label>
        <label v-if="signup || pending"
          ><input type="checkbox" v-model="consent" required />我同意{{
            signup ? '首次验证时注册会员' : ''
          }}{{ pending ? (signup ? '并' : '') + '绑定当前微信' : '' }}</label
        >
        <button :disabled="!sent">登录</button>
        <button
          v-if="allowWechat && !pending"
          type="button"
          @click="run(wechat)"
        >
          微信扫码登录
        </button>
      </fieldset>
    </form>
  </main>
</template>
<style scoped>
main {
  max-width: 26rem;
  margin: 8vh auto;
  padding: 1rem;
  font: 1rem/1.6 system-ui;
  color: #20324a;
}
fieldset {
  display: grid;
  gap: 1rem;
  padding: 1.5rem;
  border: 1px solid #dde3ed;
  border-radius: 12px;
}
button,
input:not([type='checkbox']) {
  box-sizing: border-box;
  width: 100%;
  padding: 0.7rem;
  border: 1px solid #b5c0d0;
  border-radius: 6px;
  font: inherit;
}
button {
  background: #eff4ff;
  color: #20488b;
  cursor: pointer;
}
button:not([type]) {
  background: #2456ce;
  color: white;
}
button:disabled {
  opacity: 0.55;
}
</style>
