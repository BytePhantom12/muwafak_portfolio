import { useState, useEffect } from 'react';
import { HiPencil, HiCheck, HiXMark, HiEnvelope, HiPhone, HiMapPin, HiTrash, HiEye, HiChatBubbleLeftRight } from 'react-icons/hi2';
import { portfolioAPI, contactAPI } from '../../services/api';
import { usePortfolioData } from '../../context/usePortfolioData';

export default function ContactManager() {
  const { portfolioData, updateLocalPortfolio } = usePortfolioData();
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    email: '',
    phone: '',
    location: '',
    availability: '',
  });

  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [replyText, setReplyText] = useState('');

  useEffect(() => {
    if (!isEditing) {
      setFormData({
        email: portfolioData.contact?.email || '',
        phone: portfolioData.contact?.phone || '',
        location: portfolioData.profile?.location || portfolioData.about?.location || '',
        availability: portfolioData.profile?.availability || 'Available for freelance work',
      });
      setLoading(false);
    }
  }, [portfolioData, isEditing]);

  useEffect(() => {
    let active = true;

    const loadMessages = async () => {
      try {
        setMessagesLoading(true);
        const response = await contactAPI.getMessages();
        if (active) {
          setMessages(Array.isArray(response.data) ? response.data : []);
        }
      } catch (error) {
        if (active) {
          console.error('Error fetching messages:', error);
          alert('Failed to load messages');
        }
      } finally {
        if (active) setMessagesLoading(false);
      }
    };

    loadMessages();
    return () => { active = false; };
  }, []);

  const fetchMessages = async () => {
    try {
      setMessagesLoading(true);
      const response = await contactAPI.getMessages();
      setMessages(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      console.error('Error fetching messages:', error);
      alert('Failed to load messages');
    } finally {
      setMessagesLoading(false);
    }
  };

  const handleSave = async () => {
    if (saving) return; // Prevent duplicate submissions
    
    try {
      setSaving(true);
      const updateData = {
        contact: {
          email: formData.email,
          phone: formData.phone,
        },
        profile: {
          location: formData.location,
          availability: formData.availability,
        },
      };
      await portfolioAPI.updatePortfolio(updateData);
      updateLocalPortfolio(updateData);
      setIsEditing(false);
      alert('Contact information updated successfully!');
    } catch (error) {
      console.error('Error saving contact data:', error);
      alert('Failed to save contact data: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setFormData({
      email: portfolioData.contact?.email || '',
      phone: portfolioData.contact?.phone || '',
      location: portfolioData.profile?.location || portfolioData.about?.location || '',
      availability: portfolioData.profile?.availability || 'Available for freelance work',
    });
    setIsEditing(false);
  };

  const toggleMessageRead = async (id, currentReadStatus) => {
    try {
      await contactAPI.markAsRead(id, !currentReadStatus);
      setMessages(messages.map(msg => 
        msg._id === id ? { ...msg, read: !currentReadStatus } : msg
      ));
    } catch (error) {
      console.error('Error updating message:', error);
      alert('Failed to update message status');
    }
  };

  const deleteMessage = async (id) => {
    if (confirm('Are you sure you want to delete this message?')) {
      try {
        await contactAPI.deleteMessage(id);
        setMessages(messages.filter(msg => msg._id !== id));
        if (selectedMessage?._id === id) {
          setSelectedMessage(null);
        }
        alert('Message deleted successfully');
      } catch (error) {
        console.error('Error deleting message:', error);
        alert('Failed to delete message');
      }
    }
  };

  const viewMessage = (message) => {
    setSelectedMessage(message);
    setReplyText(message.replyMessage || '');
    if (!message.read) {
      toggleMessageRead(message._id, message.read);
    }
  };

  const saveReply = async () => {
    if (!selectedMessage || !replyText.trim()) return;
    
    try {
      await contactAPI.addReply(selectedMessage._id, replyText);
      setMessages(messages.map(msg => 
        msg._id === selectedMessage._id 
          ? { ...msg, replyMessage: replyText, replied: true, read: true }
          : msg
      ));
      alert('Reply saved successfully!');
      setSelectedMessage(null);
      setReplyText('');
    } catch (error) {
      console.error('Error saving reply:', error);
      alert('Failed to save reply');
    }
  };

  const unreadCount = messages.filter(msg => !msg.read).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-2xl font-bold font-display text-gradient mb-6">Contact Management</h2>

      {/* Contact Information */}
      <div className="glass-card p-4 sm:p-6 rounded-2xl mb-6">
        <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between mb-6">
          <h3 className="text-lg font-semibold text-text-primary">Contact Information</h3>
          {!isEditing ? (
            <button onClick={() => setIsEditing(true)} className="btn-primary text-sm" disabled={loading}>
              <HiPencil className="w-4 h-4" />
              Edit
            </button>
          ) : (
            <div className="flex gap-2">
              <button onClick={handleSave} className="btn-primary text-sm" disabled={saving}>
                {saving ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <HiCheck className="w-4 h-4" />
                    Save
                  </>
                )}
              </button>
              <button onClick={handleCancel} className="btn-outline text-sm" disabled={saving}>
                <HiXMark className="w-4 h-4" />
                Cancel
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-primary mb-2 flex items-center gap-2">
              <HiEnvelope className="w-4 h-4" />
              Email
            </label>
            <input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              disabled={!isEditing}
              className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-text-primary mb-2 flex items-center gap-2">
              <HiPhone className="w-4 h-4" />
              Phone
            </label>
            <input
              type="tel"
              value={formData.phone}
              onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              disabled={!isEditing}
              className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-text-primary mb-2 flex items-center gap-2">
              <HiMapPin className="w-4 h-4" />
              Location
            </label>
            <input
              type="text"
              value={formData.location}
              onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              disabled={!isEditing}
              className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Availability Status</label>
            <input
              type="text"
              value={formData.availability}
              onChange={(e) => setFormData({ ...formData, availability: e.target.value })}
              disabled={!isEditing}
              className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>
        </div>
      </div>

      {/* Messages Inbox */}
      <div className="glass-card p-4 sm:p-6 rounded-2xl">
        <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between mb-6">
          <h3 className="text-lg font-semibold text-text-primary">
            Messages Inbox
            {unreadCount > 0 && (
              <span className="ml-2 text-xs px-2 py-1 rounded-full bg-accent/10 text-accent border border-accent/25">
                {unreadCount} new
              </span>
            )}
          </h3>
          <button 
            onClick={fetchMessages}
            className="btn-outline text-sm"
            disabled={messagesLoading}
          >
            {messagesLoading ? 'Loading...' : 'Refresh'}
          </button>
        </div>

        {messagesLoading ? (
          <div className="flex items-center justify-center py-12">
            <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : messages.length > 0 && (
          <div className="space-y-3">
            {messages.map((msg) => (
              <div
                key={msg._id}
                className={`p-4 rounded-xl border transition-all ${
                  msg.read
                    ? 'bg-border-base/10 border-border-base/20'
                    : 'bg-accent/5 border-accent/20'
                }`}
              >
                <div className="mb-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <h4 className="break-words font-semibold text-text-primary">{msg.name}</h4>
                      {msg.replied && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400">
                          Replied
                        </span>
                      )}
                    </div>
                    <p className="break-all text-xs text-text-muted">{msg.email}</p>
                    <p className="mt-1 break-words text-sm font-medium text-text-primary">{msg.subject}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <span className="mr-auto text-xs text-text-muted sm:mr-0">
                      {new Date(msg.createdAt).toLocaleDateString()}
                    </span>
                    <button
                      onClick={() => viewMessage(msg)}
                      className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors"
                      title="View message"
                    >
                      <HiEye className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => toggleMessageRead(msg._id, msg.read)}
                      className={`text-xs px-2 py-1 rounded-lg transition-colors ${
                        msg.read
                          ? 'bg-border-base/20 text-text-muted hover:bg-border-base/40 hover:text-text-primary'
                          : 'bg-accent/10 text-accent hover:bg-accent/20 border border-accent/20'
                      }`}
                    >
                      {msg.read ? 'Mark Unread' : 'Mark Read'}
                    </button>
                    <button
                      onClick={() => deleteMessage(msg._id)}
                      className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                      title="Delete"
                    >
                      <HiTrash className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <p className="text-sm text-text-muted line-clamp-2">{msg.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Message Detail Modal */}
      {selectedMessage && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/30 p-0 backdrop-blur-sm sm:items-center sm:justify-center sm:p-4">
          <div className="glass-card max-h-[100dvh] w-full max-w-2xl overflow-y-auto rounded-b-none rounded-t-2xl p-4 sm:max-h-[90vh] sm:rounded-2xl sm:p-6">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="break-words text-lg font-bold text-text-primary sm:text-xl">{selectedMessage.subject}</h3>
                <p className="mt-1 break-words text-sm text-text-muted">
                  From: {selectedMessage.name} ({selectedMessage.email})
                </p>
                <p className="text-xs text-text-muted/80 mt-1">
                  {new Date(selectedMessage.createdAt).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => setSelectedMessage(null)}
                className="p-2 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-text-primary"
              >
                <HiXMark className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-border-base/15 rounded-xl p-4 mb-4">
              <p className="text-sm text-text-primary whitespace-pre-wrap">{selectedMessage.message}</p>
            </div>

            {selectedMessage.replied && selectedMessage.replyMessage && (
              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <HiChatBubbleLeftRight className="w-4 h-4 text-emerald-400" />
                  <span className="text-sm font-semibold text-emerald-400">Your Reply</span>
                </div>
                <p className="text-sm text-text-primary whitespace-pre-wrap">{selectedMessage.replyMessage}</p>
              </div>
            )}

            <div className="space-y-3">
              <label className="block text-sm font-medium text-text-primary">
                {selectedMessage.replied ? 'Update Reply' : 'Add Reply'}
              </label>
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                rows={4}
                className="form-input resize-none"
                placeholder="Type your reply here..."
              />
              <div className="grid grid-cols-1 gap-2 min-[430px]:grid-cols-2">
                <button
                  onClick={saveReply}
                  className="btn-primary text-sm"
                  disabled={!replyText.trim()}
                >
                  <HiCheck className="w-4 h-4" />
                  Save Reply
                </button>
                <button
                  onClick={() => setSelectedMessage(null)}
                  className="btn-outline text-sm"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
