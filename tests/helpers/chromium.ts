// Match the native diagnostics on Windows. Leave the renderer selection to
// Chromium on other GPU-enabled hosts. Software rendering remains opt-in in CI
// through the default (no hardware flag) configuration.
const native = ['1', 'd3d11'].includes(process.env.MIDMILE_TEST_GPU ?? '');
export const chromiumLaunch = {
  args: native
    ? process.platform === 'win32' ? ['--use-angle=d3d11'] : []
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};
