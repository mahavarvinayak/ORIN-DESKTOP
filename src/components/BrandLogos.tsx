import type { SVGProps } from "react";

export function LinkedInLogo({ size = 20, className, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect width="24" height="24" rx="4.5" fill="#0A66C2" />
      <path
        d="M7.5 9.8V17.5H5V9.8H7.5ZM7.66 7.36C7.66 8.13 7.08 8.75 6.23 8.75H6.21C5.4 8.75 4.84 8.13 4.84 7.36C4.84 6.57 5.42 5.97 6.25 5.97C7.08 5.97 7.64 6.57 7.66 7.36ZM19.16 13.08V17.5H16.66V13.38C16.66 12.34 16.29 11.63 15.36 11.63C14.65 11.63 14.23 12.11 14.04 12.57C13.97 12.74 13.95 12.97 13.95 13.2V17.5H11.45C11.45 17.5 11.48 10.52 11.45 9.8H13.95V10.89C14.28 10.38 14.88 9.65 16.21 9.65C17.86 9.65 19.16 10.73 19.16 13.08Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function GmailLogo({ size = 20, className, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M3.5 19.5H6.5V11.3L2 7.9V18C2 18.83 2.67 19.5 3.5 19.5Z" fill="#4285F4" />
      <path d="M17.5 19.5H20.5C21.33 19.5 22 18.83 22 18V7.9L17.5 11.3V19.5Z" fill="#34A853" />
      <path d="M17.5 6.4V11.3L22 7.9V6.2C22 4.35 19.89 3.3 18.41 4.41L17.5 5.1V6.4Z" fill="#FBBC05" />
      <path d="M6.5 11.3V6.4L12 10.52L17.5 6.4V11.3L12 15.42L6.5 11.3Z" fill="#EA4335" />
      <path d="M2 6.2V7.9L6.5 11.3V6.4L5.59 4.41C4.11 3.3 2 4.35 2 6.2Z" fill="#C5221F" />
    </svg>
  );
}

export function OutlookLogo({ size = 20, className, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="8" y="4" width="14" height="16" rx="2" fill="#0364B8" />
      <path d="M8 7.5L15 12L22 7.5V18C22 19.1 21.1 20 20 20H10C8.9 20 8 19.1 8 18V7.5Z" fill="#28A8EA" />
      <path d="M8 6C8 4.9 8.9 4 10 4H20C21.1 4 22 4.9 22 6V7.5L15 12L8 7.5V6Z" fill="#0078D4" />
      <rect x="2" y="6.5" width="11" height="11" rx="2" fill="#0A2767" />
      <path
        d="M7.5 9.1C5.9 9.1 4.7 10.35 4.7 12C4.7 13.65 5.9 14.9 7.5 14.9C9.1 14.9 10.3 13.65 10.3 12C10.3 10.35 9.1 9.1 7.5 9.1ZM7.5 13.55C6.65 13.55 6.08 12.88 6.08 12C6.08 11.12 6.65 10.45 7.5 10.45C8.35 10.45 8.92 11.12 8.92 12C8.92 12.88 8.35 13.55 7.5 13.55Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
