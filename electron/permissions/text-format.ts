export const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}…`);

export const blank = (text: string) => text.replace(/[^\r\n]/g, " ");
