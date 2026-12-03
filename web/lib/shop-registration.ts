export const shopRegistrationErrors = {
  email: "Enter a valid owner email address, such as owner@example.com.",
  shopContact: "Enter an 11-digit mobile number or a landline with its area code.",
  shopEmail: "Enter a valid shop email address, such as shop@example.com.",
};

const emailLocalPart = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isRegistrationEmail(value: string) {
  const email = value.trim();
  const [local, domain, extra] = email.split("@");
  if (email.length > 190 || local.length > 64 || !domain || extra !== undefined) return false;

  const labels = domain.split(".");
  return emailLocalPart.test(local) && labels.length > 1 && labels.every((label) => domainLabel.test(label));
}

export function formatShopContact(value: string) {
  const digits = value.trim().replace(/^\((0\d{1,2})\)/, "$1").replace(/[\s-]/g, "");
  if (/^0[89]\d{9}$/.test(digits)) return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  if (/^02\d{8}$/.test(digits)) return `${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`;
  if (/^0(?:[3-7][2-9]|8[2-8])\d{7}$/.test(digits)) return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  return null;
}
