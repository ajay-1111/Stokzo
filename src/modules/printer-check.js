// Shared by the server and the print helper in the shop.
/** Printers are only ever on the shop's own network. */
const PRIVATE_IP = /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|127\.0\.0\.1)$/;
/** What is wrong with how a printer is set up, or null. The print helper checks this too. */
export function printerProblem(p) {
  if (p.mode === 'network' && (!PRIVATE_IP.test(p.address) || p.address.split('.').some(n => n > 255))) return 'Enter the printer’s address on your shop network, like 192.168.1.50';
  if (p.mode === 'windows' && !/^[A-Za-z0-9_-]{1,40}$/.test(p.name)) return 'Share the printer in Windows with a name using only letters, numbers and dashes';
  if (p.mode === 'cups' && !/^[A-Za-z0-9_-]{1,60}$/.test(p.name)) return 'Enter the printer’s name as the computer lists it';
  if (p.mode === 'device' && !/^\/dev\/(usb\/)?lp\d{1,2}$/.test(p.name)) return 'Enter a printer device such as /dev/usb/lp0';
  return null;
}
