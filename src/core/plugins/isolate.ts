import { getQuickJS } from 'quickjs-emscripten';
// 每次执行使用独立的 Wasm 上下文，不暴露宿主函数、模块加载器或外部句柄。
export async function evaluate(source: string, data?: unknown) {
  const wasm = await getQuickJS();
  const rt = wasm.newRuntime();
  try {
    rt.setMemoryLimit(4 * 1024 * 1024);
    rt.setMaxStackSize(256 * 1024);
    const end = performance.now() + 50;
    rt.setInterruptHandler(() => performance.now() > end);
    const vm = rt.newContext();
    try {
      const expression = '((data)=>{"use strict";return (' + source + '\n)})';
      const result = vm.evalCode(
        data === undefined
          ? expression + ';true'
          : expression + '(' + JSON.stringify(data) + ')',
      );
      if (result.error) {
        result.error.dispose();
        throw Error('插件规则执行失败');
      }
      try {
        return vm.eq(result.value, vm.true);
      } finally {
        result.value.dispose();
      }
    } finally {
      vm.dispose();
    }
  } finally {
    rt.dispose();
  }
}
