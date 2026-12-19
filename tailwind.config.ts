import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#17212b",
        canvas: "#f5f7f8",
        brand: "#176b5b",
      },
    },
  },
  plugins: [],
};

export default config;