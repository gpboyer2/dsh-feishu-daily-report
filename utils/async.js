/** 等待工具：异步等待让出事件循环，同步等待只给确知可以阻塞当前线程的调用方。 */

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 同步等待：等锁期间不占事件循环；浏览器主线程不可用，仅限 Node 侧。 */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
