export { ChildProcessAdapter, type ChildProcessAdapterOptions } from './child-process.js';
export { SystemdAdapter, type SystemdAdapterOptions, type SystemdScope } from './systemd.js';
export {
  WindowsSupervisorAdapter,
  getWindowsBootTaskName,
  installWindowsBootTask,
  isWindowsBootTaskInstalled,
  uninstallWindowsBootTask,
  type WindowsBootTaskOptions,
  type WindowsSupervisorAdapterOptions,
} from './windows-supervisor.js';
export {
  getSupervisorPaths,
  runWindowsSupervisorWorker,
  type SupervisorWorkerOptions,
} from './windows-supervisor-worker.js';
