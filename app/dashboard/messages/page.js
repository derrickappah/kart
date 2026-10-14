'use client';

import ConversationList from '../../../components/messages/ConversationList';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';

export default function InboxPage() {
    return (
        <>
            {/* Mobile / Tablet: renders conversation list */}
            <div className="block lg:hidden h-full">
                <ConversationList />
            </div>

            {/* Desktop right pane placeholder when no conversation is selected */}
            <div className="hidden lg:flex flex-col items-center justify-center h-full text-center p-8 bg-gray-50/50 dark:bg-[#181a1d]">
                <div className="size-20 rounded-3xl bg-primary/10 text-primary flex items-center justify-center mb-4 shadow-sm">
                    <DynamicLucideIcon name="chat" size={36} />
                </div>
                <h3 className="text-xl font-black text-gray-900 dark:text-white mb-2">Your Messages</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 max-w-sm mb-6 leading-relaxed">
                    Select a conversation from the left to view listing details and chat in real-time with campus buyers and sellers.
                </p>
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-[#242428] border border-gray-200 dark:border-gray-800 text-xs font-bold text-gray-600 dark:text-gray-300 shadow-sm">
                    <DynamicLucideIcon name="lock" size={14} className="text-primary" />
                    <span>Direct student-to-student messaging</span>
                </div>
            </div>
        </>
    );
}
