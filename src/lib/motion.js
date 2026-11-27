const easeIn = [0.46, 0, 0.7, 0.45];
const easeOut = [0.22, 0.78, 0.24, 1];

export const pageMotion = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.44, ease: easeOut } },
  exit: { opacity: 0, transition: { duration: 0.17, ease: easeIn } },
};

export const backdropMotion = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.3, ease: easeOut } },
  exit: { opacity: 0, transition: { duration: 0.19, ease: easeIn } },
};

export const dialogMotion = {
  initial: { opacity: 0, y: 18, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.36, ease: easeOut } },
  exit: { opacity: 0, y: 10, scale: 0.99, transition: { duration: 0.19, ease: easeIn } },
};

export const popoverMotion = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.27, ease: easeOut } },
  exit: { opacity: 0, y: -3, transition: { duration: 0.16, ease: easeIn } },
};

export const disclosureMotion = {
  initial: { opacity: 0, height: 0 },
  animate: {
    opacity: 1,
    height: "auto",
    transition: { duration: 0.32, ease: easeOut },
  },
  exit: { opacity: 0, height: 0, transition: { duration: 0.21, ease: easeIn } },
};

export const resultsMotion = {
  initial: { opacity: 0.35, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.34, ease: easeOut } },
};
