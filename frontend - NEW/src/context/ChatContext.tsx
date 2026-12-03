import React, { createContext, useContext, useState, useCallback } from 'react';

export interface ChatRecipient {
  id: number | string;
  name: string;
  role?: string;
  is_admin?: boolean;
  user_id?: string;
  employee_number?: string;
}

interface ChatContextType {
  isChatOpen: boolean;
  selectedRecipient: ChatRecipient | null;
  openChat: (recipient?: ChatRecipient | null) => void;
  closeChat: () => void;
  toggleChat: () => void;
  isGroupModalOpen: boolean;
  openGroupModal: () => void;
  closeGroupModal: () => void;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [selectedRecipient, setSelectedRecipient] = useState<ChatRecipient | null>(null);
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);

  const openChat = useCallback((recipient?: ChatRecipient | null) => {
    setSelectedRecipient(recipient ?? null);
    setIsChatOpen(true);
  }, []);

  const closeChat = useCallback(() => {
    setIsChatOpen(false);
  }, []);

  const toggleChat = useCallback(() => {
    setIsChatOpen(prev => !prev);
  }, []);

  const openGroupModal = useCallback(() => {
    setIsGroupModalOpen(true);
  }, []);

  const closeGroupModal = useCallback(() => {
    setIsGroupModalOpen(false);
  }, []);

  return (
    <ChatContext.Provider value={{ 
      isChatOpen, 
      selectedRecipient, 
      openChat, 
      closeChat, 
      toggleChat,
      isGroupModalOpen,
      openGroupModal,
      closeGroupModal
    }}>
      {children}
    </ChatContext.Provider>
  );
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (context === undefined) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
};
