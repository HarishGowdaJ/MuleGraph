// Bank and card-network marks used on the landing page. Sources and licences: public/logos/CREDITS.md
export type Mark = { file: string; name: string; ring: 0 | 1 };
export const MARKS: Mark[] = [
  { file: "visa.svg", name: "Visa", ring: 0 },
  { file: "mastercard.svg", name: "Mastercard", ring: 0 },
  { file: "rupay.svg", name: "RuPay", ring: 0 },
  { file: "upi.svg", name: "UPI", ring: 0 },
  { file: "amex.svg", name: "American Express", ring: 0 },
  { file: "sbi.svg", name: "State Bank of India", ring: 1 },
  { file: "icici.svg", name: "ICICI Bank", ring: 1 },
  { file: "hdfc.svg", name: "HDFC Bank", ring: 1 },
  { file: "axis.svg", name: "Axis Bank", ring: 1 },
  { file: "pnb.svg", name: "Punjab National Bank", ring: 1 },
  { file: "bob.png", name: "Bank of Baroda", ring: 1 },
  { file: "hsbc.svg", name: "HSBC", ring: 1 },
  { file: "citi.svg", name: "Citi", ring: 1 },
  { file: "jpmorgan.svg", name: "JPMorgan Chase", ring: 1 },
  { file: "bofa.svg", name: "Bank of America", ring: 1 },
  { file: "stanchart.svg", name: "Standard Chartered", ring: 1 },
];
