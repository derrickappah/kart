'use client';

import ConversationList from '../../../components/messages/ConversationList';

export default function MessagesLayout({ children }) {
    return (
        <div className="w-full h-full overflow-hidden">
            {/* Desktop Edge-to-Edge Split View (lg: and above) */}
            <div className="hidden lg:flex w-full h-full overflow-hidden bg-white dark:bg-[#242428]">
                {/* Left Pane: Conversation List (Fixed width 360px / 400px) */}
                <div className="w-[360px] xl:w-[400px] shrink-0 border-r border-gray-100 dark:border-gray-800 h-full overflow-hidden flex flex-col bg-white dark:bg-[#242428]">
                    <ConversationList isDesktopSplitView={true} />
                </div>
                {/* Right Pane: Active Thread or Placeholder (Fluidly fills remaining space) */}
                <div className="flex-1 h-full min-w-0 overflow-hidden flex flex-col relative bg-[#f6f7f8] dark:bg-[#111d21]">
                    {children}
                </div>
            </div>

            {/* Mobile / Tablet Container (< lg: Strictly preserved) */}
            <div className="block lg:hidden h-full w-full max-w-md mx-auto">
                {children}
            </div>
        </div>
    );
}
