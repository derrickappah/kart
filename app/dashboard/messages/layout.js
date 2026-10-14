'use client';

import ConversationList from '../../../components/messages/ConversationList';

export default function MessagesLayout({ children }) {
    return (
        <div className="w-full max-w-md lg:max-w-7xl mx-auto lg:px-6 lg:py-6 h-full">
            {/* Desktop Split-Pane Container (lg: and above) */}
            <div className="hidden lg:grid lg:grid-cols-12 bg-white dark:bg-[#242428] border border-gray-100 dark:border-gray-800 rounded-3xl shadow-sm overflow-hidden h-[calc(100vh-7.5rem)]">
                {/* Left Pane: Conversation List */}
                <div className="lg:col-span-5 xl:col-span-4 border-r border-gray-100 dark:border-gray-800 h-full w-full overflow-hidden flex flex-col">
                    <ConversationList isDesktopSplitView={true} />
                </div>
                {/* Right Pane: Active Thread or Placeholder */}
                <div className="lg:col-span-7 xl:col-span-8 h-full w-full overflow-hidden flex flex-col relative bg-[#f6f7f8] dark:bg-[#111d21]">
                    {children}
                </div>
            </div>

            {/* Mobile / Tablet Container (< lg: Strictly preserved) */}
            <div className="block lg:hidden h-full">
                {children}
            </div>
        </div>
    );
}
