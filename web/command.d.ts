export const FILE_PLACEHOLDER: string;
export function runCommand(spec: { program: string[]; config: string; recipe: string; slots: string[] }, shell: 'posix' | 'cmd' | 'powershell'): string;
