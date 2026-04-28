import { HTMLAttributes } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../../utils/cn';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  hoverable?: boolean;
}

export default function Card({ hoverable = false, className, children, ...props }: CardProps) {
  if (hoverable) {
    return (
      <motion.div
        whileHover={{ y: -4, boxShadow: '6px 6px 0px #000000' }}
        transition={{ duration: 0.15 }}
        className={cn('bg-white border-[3px] border-[#000000] rounded-xl neo-shadow p-4', className)}
        onClick={props.onClick}
        id={props.id}
        style={props.style}
        aria-label={props['aria-label']}
      >
        {children}
      </motion.div>
    );
  }
  return (
    <div className={cn('bg-white border-[3px] border-[#000000] rounded-xl neo-shadow p-4', className)} {...props}>
      {children}
    </div>
  );
}
