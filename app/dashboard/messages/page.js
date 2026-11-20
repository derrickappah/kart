'use client';

import ConversationList from '../../../components/messages/ConversationList';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';

export default function InboxPage() {
    return (
        <>
            {/* Mobile & Small Tablet (< md): renders conversation list */}
            <div className="block md:hidden h-full">
                <ConversationList />
            </div>

            {/* Tablet & Desktop right pane placeholder when no conversation is selected */}
            <div className="hidden md:flex flex-col items-center justify-center h-full text-center p-8 bg-gray-50/50 dark:bg-[#181a1d]">
                <EmptyStateIllustration name="messages" size="lg" className="mb-4" priority />
                <h3 className="text-xl font-black text-gray-900 dark:text-white mb-2">Your Messages</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 max-w-sm leading-relaxed">
                    Select a conversation from the left to view listing details and chat in real-time with campus buyers and sellers.
                </p>
            </div>
        </>
    );
}
