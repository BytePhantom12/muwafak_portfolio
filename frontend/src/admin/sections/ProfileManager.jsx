import { useState, useEffect } from 'react';
import { HiPencil, HiCheck, HiXMark, HiPlus, HiTrash, HiEye } from 'react-icons/hi2';
import { portfolioAPI, uploadAPI, resolveBackendUrl } from '../../services/api';
import { cloudinaryUrl, IMAGE_SIZES } from '../../utils/cloudinary';
import { usePortfolioData } from '../../context/usePortfolioData';
import Modal from '../../components/Modal';
import FileUpload from '../../components/FileUpload';

export default function ProfileManager() {
  const { portfolioData, refreshPortfolio } = usePortfolioData();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Count of uploads still in flight; Save stays disabled until they land, or the old file is saved.
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploading = uploadingCount > 0;
  
  // Modal states
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState('edit'); // 'edit', 'view'
  
  const [formData, setFormData] = useState({
    name: '',
    role: '',
    heroDescription: '',
    typingPhrases: [],
    cvUrl: '',
    profileImage: '',
    aboutImage: null,
    title: '',
    shortDescription: '',
    location: '',
    education: '',
    languages: '',
    availability: '',
    email: '',
    socials: [],
  });

  const [_uploadedFiles, setUploadedFiles] = useState({
    cv: null,
    profileImage: null,
    aboutImage: null
  });

  useEffect(() => {
    if (showModal) return;
    if (!portfolioData) return;

    setFormData({
      name: portfolioData.name || portfolioData.profile?.name || '',
      role: portfolioData.role || portfolioData.profile?.title || '',
      heroDescription: portfolioData.heroDescription || portfolioData.profile?.bio || '',
      typingPhrases: portfolioData.typingPhrases || [],
      cvUrl: portfolioData.cvUrl || portfolioData.profile?.resume || '',
      profileImage: portfolioData.profile?.profileImage || '',
      aboutImage: portfolioData.profile?.aboutImage || null,
      title: portfolioData.about?.introHeading || '',
      shortDescription: portfolioData.about?.introDescription || '',
      email: portfolioData.contact?.email || portfolioData.profile?.email || '',
      location: portfolioData.about?.location || portfolioData.profile?.location || '',
      education: portfolioData.about?.education || portfolioData.education?.[0]?.degree || '',
      languages: portfolioData.about?.languages || portfolioData.profile?.languages || '',
      availability: portfolioData.profile?.availability || '',
      socials: portfolioData.socials || (portfolioData.contact?.social ? Object.entries(portfolioData.contact.social).map(([key, value]) => ({
        id: key,
        label: key.charAt(0).toUpperCase() + key.slice(1),
        href: value,
        icon: `Fa${key.charAt(0).toUpperCase() + key.slice(1)}`
      })) : []),
    });
    setLoading(false);
  }, [portfolioData, showModal]);

  const openModal = (mode) => {
    setModalMode(mode);
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setUploadedFiles({ cv: null, profileImage: null, aboutImage: null });
  };

  const handleFileUpload = async (fileData, type) => {
    // Functional updates throughout: an upload takes seconds, and spreading the `formData` captured
    // when it started would revert anything typed meanwhile.
    if (!fileData) {
      setUploadedFiles((prev) => ({ ...prev, [type]: null }));
      if (type === 'cv') {
        setFormData((prev) => ({ ...prev, cvUrl: '' }));
      } else {
        // null, not '': image fields are embedded image objects and the server rejects a string.
        setFormData((prev) => ({ ...prev, [type]: null }));
      }
      return;
    }

    setUploadingCount((count) => count + 1);
    try {
      const uploadType = type === 'cv' ? 'document' : 'profile';
      const response = await uploadAPI.uploadFile(fileData.file, uploadType);
      setUploadedFiles((prev) => ({ ...prev, [type]: response.data }));

      if (type === 'cv') {
        setFormData((prev) => ({ ...prev, cvUrl: response.data.url }));
      } else {
        setFormData((prev) => ({ ...prev, [type]: {
          secure_url: response.data.secure_url,
          public_id: response.data.public_id,
          width: response.data.width ?? null,
          height: response.data.height ?? null,
          format: response.data.format ?? null,
        } }));
      }
    } catch (error) {
      console.error(`Error uploading ${type}:`, error);
      alert(`Failed to upload ${type}: ` + error.message);
    } finally {
      setUploadingCount((count) => count - 1);
    }
  };

  const handleSave = async () => {
    if (saving || uploading) return; // Prevent duplicate submissions and saving before an upload lands
    
    try {
      setSaving(true);
      
      const updateData = {
        profile: {
          name: formData.name,
          title: formData.role,
          bio: formData.heroDescription,
          resume: formData.cvUrl,
          profileImage: formData.profileImage || null,
          aboutImage: formData.aboutImage || null,
          location: formData.location,
          languages: formData.languages,
          availability: formData.availability,
          email: formData.email,
        },
        about: {
          introHeading: formData.title,
          introDescription: formData.shortDescription,
          location: formData.location,
          role: formData.role,
          education: formData.education,
          languages: formData.languages,
        },
        contact: {
          email: formData.email,
          social: formData.socials.reduce((acc, social) => {
            acc[social.id] = social.href;
            return acc;
          }, {}),
        },
        socials: formData.socials,
        typingPhrases: formData.typingPhrases,
      };

      await portfolioAPI.updatePortfolio(updateData);
      await refreshPortfolio();
      alert('Profile updated successfully!');
      closeModal();
    } catch (error) {
      console.error('Error saving profile:', error);
      alert('Failed to save profile: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const addSocial = () => {
    setFormData({
      ...formData,
      socials: [...formData.socials, { id: '', label: '', href: '', icon: '' }]
    });
  };

  const updateSocial = (index, field, value) => {
    const newSocials = [...formData.socials];
    newSocials[index][field] = value;
    setFormData({ ...formData, socials: newSocials });
  };

  const removeSocial = (index) => {
    setFormData({
      ...formData,
      socials: formData.socials.filter((_, i) => i !== index)
    });
  };

  const getFileUrl = (urlValue) => {
    if (!urlValue) return null;
    const url = typeof urlValue === 'object' ? (urlValue.secure_url || urlValue.url || urlValue.secureUrl) : urlValue;
    if (!url) return null;
    
    // If it's already a full URL (Cloudinary or external), return as is — scaled down for the
    // preview thumbnail, which is only 96px.
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return cloudinaryUrl(url, { width: IMAGE_SIZES.adminThumb, crop: 'limit' });
    }
    
    // Legacy local uploads - convert to backend URL
    if (url.startsWith('/uploads')) {
      return resolveBackendUrl(url);
    }
    
    return url;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between mb-6">
        <h2 className="text-2xl font-bold font-display text-gradient">Profile Management</h2>
        <div className="grid w-full grid-cols-2 gap-2 min-[430px]:flex min-[430px]:w-auto">
          <button 
            onClick={() => openModal('view')} 
            className="btn-outline text-sm"
          >
            <HiEye className="w-4 h-4" />
            View Profile
          </button>
          <button 
            onClick={() => openModal('edit')} 
            className="btn-primary text-sm"
          >
            <HiPencil className="w-4 h-4" />
            Edit Profile
          </button>
        </div>
      </div>

      {/* Profile Summary Card */}
      <div className="glass-card p-4 sm:p-6 rounded-2xl">
        <div className="flex flex-col gap-4 min-[430px]:flex-row min-[430px]:items-start sm:gap-6">
          <div className="h-24 w-24 shrink-0 self-center overflow-hidden rounded-2xl bg-gradient-to-br from-accent/20 to-accent-dark/20 min-[430px]:self-auto">
            <img
              src={getFileUrl(formData.profileImage) || '/profile.png'}
              alt={formData.name ? `${formData.name} profile` : 'Portfolio profile'}
              className="w-full h-full object-cover"
              width={96}
              height={96}
              onError={(event) => { event.currentTarget.src = '/profile.png'; }}
            />
          </div>
          <div className="min-w-0 flex-1 text-center min-[430px]:text-left">
            <h3 className="text-xl font-bold text-text-primary mb-1">{formData.name}</h3>
            <p className="text-accent mb-2">{formData.role}</p>
            <p className="text-sm text-text-muted mb-3">{formData.heroDescription}</p>
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-text-muted min-[430px]:justify-start">
              {formData.location && <span>📍 {formData.location}</span>}
              {formData.education && <span>🎓 {formData.education}</span>}
              {formData.languages && <span>🌍 {formData.languages}</span>}
            </div>
          </div>
        </div>
        
        {/* Social Links */}
        {formData.socials.length > 0 && (
          <div className="mt-6 pt-6 border-t border-border-base/30">
            <p className="text-sm text-text-muted mb-3">Social Media</p>
            <div className="flex flex-wrap gap-2">
              {formData.socials.map((social, index) => (
                <span key={index} className="text-xs px-3 py-1 rounded-full bg-accent/10 text-accent border border-accent/20">
                  {social.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modal */}
      <Modal
        isOpen={showModal}
        onClose={closeModal}
        title={modalMode === 'edit' ? 'Edit Profile' : 'View Profile'}
        size="lg"
      >
        <div className="space-y-6">
          {/* Profile Images & CV Upload */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FileUpload
              label="Hero Image (circle)"
              accept="image/*"
              value={getFileUrl(formData.profileImage) || '/profile.png'}
              onChange={(fileData) => handleFileUpload(fileData, 'profileImage')}
              type="image"
              placeholder="Upload your profile photo"
            />

            <div>
              <FileUpload
                label="About Image (rectangle)"
                accept="image/*"
                value={getFileUrl(formData.aboutImage)}
                onChange={(fileData) => handleFileUpload(fileData, 'aboutImage')}
                type="image"
                placeholder="Upload a portrait for the About section"
              />
              <p className="mt-2 text-xs text-text-muted">
                Optional. Leave empty to reuse the Hero image. A tall portrait (about 9:10) fits best.
              </p>
            </div>
            
            <FileUpload
              label="CV/Resume"
              accept=".pdf,.doc,.docx,.odt,.rtf,.txt"
              value={getFileUrl(formData.cvUrl)}
              onChange={(fileData) => handleFileUpload(fileData, 'cv')}
              type="document"
              placeholder="Upload your CV or resume (PDF, Word, ODT, RTF, TXT)"
            />
          </div>

          {/* Basic Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold text-text-primary">Basic Information</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-text-primary mb-2">Full Name</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  disabled={modalMode === 'view'}
                  className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="Your full name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-primary mb-2">Primary Role</label>
                <input
                  type="text"
                  value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                  disabled={modalMode === 'view'}
                  className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="e.g., Frontend Developer"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-text-primary mb-2">Email</label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  disabled={modalMode === 'view'}
                  className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="contact@example.com"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-primary mb-2">Location</label>
                <input
                  type="text"
                  value={formData.location}
                  onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                  disabled={modalMode === 'view'}
                  className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="Malaysia (Available Remotely)"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">🌍 Languages</label>
              <input
                type="text"
                value={formData.languages}
                onChange={(e) => setFormData({ ...formData, languages: e.target.value })}
                disabled={modalMode === 'view'}
                className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                placeholder="English, Arabic"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Availability</label>
              <input
                type="text"
                value={formData.availability}
                onChange={(e) => setFormData({ ...formData, availability: e.target.value })}
                disabled={modalMode === 'view'}
                className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                placeholder="Available for work"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Hero Roles</label>
              <textarea
                value={formData.typingPhrases.join('\n')}
                onChange={(e) => setFormData({
                  ...formData,
                  typingPhrases: e.target.value.split('\n').map((item) => item.trim()).filter(Boolean),
                })}
                disabled={modalMode === 'view'}
                rows={3}
                className="form-input resize-none disabled:opacity-60 disabled:cursor-not-allowed"
                placeholder="One role per line"
              />
            </div>
          </div>

          {/* About Section */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold text-text-primary">About Section</h3>
            
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Title (Who Am I)</label>
              <input
                type="text"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                disabled={modalMode === 'view'}
                className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                placeholder="e.g., Full Stack Developer"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Short Description</label>
              <textarea
                value={formData.shortDescription}
                onChange={(e) => setFormData({ ...formData, shortDescription: e.target.value })}
                disabled={modalMode === 'view'}
                rows={4}
                className="form-input disabled:opacity-60 disabled:cursor-not-allowed resize-none"
                placeholder="Brief description about yourself"
              />
            </div>
          </div>

          {/* Social Media */}
          <div className="space-y-4">
            <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between">
              <h3 className="text-lg font-semibold text-text-primary">Social Media Handles</h3>
              {modalMode === 'edit' && (
                <button onClick={addSocial} className="btn-outline text-sm">
                  <HiPlus className="w-4 h-4" />
                  Add Social
                </button>
              )}
            </div>

            <div className="space-y-4">
              {formData.socials.map((social, index) => (
                <div key={index} className="grid grid-cols-1 md:grid-cols-4 gap-4 p-4 bg-border-base/10 rounded-xl">
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-2">Platform ID</label>
                    <input
                      type="text"
                      value={social.id}
                      onChange={(e) => updateSocial(index, 'id', e.target.value)}
                      disabled={modalMode === 'view'}
                      className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                      placeholder="github"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-2">Label</label>
                    <input
                      type="text"
                      value={social.label}
                      onChange={(e) => updateSocial(index, 'label', e.target.value)}
                      disabled={modalMode === 'view'}
                      className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                      placeholder="GitHub"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-2">URL</label>
                    <input
                      type="url"
                      value={social.href}
                      onChange={(e) => updateSocial(index, 'href', e.target.value)}
                      disabled={modalMode === 'view'}
                      className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                      placeholder="https://github.com/username"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <label className="block text-sm font-medium text-text-primary mb-2">Icon</label>
                      <input
                        type="text"
                        value={social.icon}
                        onChange={(e) => updateSocial(index, 'icon', e.target.value)}
                        disabled={modalMode === 'view'}
                        className="form-input disabled:opacity-60 disabled:cursor-not-allowed"
                        placeholder="FaGithub"
                      />
                    </div>
                    {modalMode === 'edit' && (
                      <button
                        onClick={() => removeSocial(index)}
                        className="p-3 rounded-xl hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                      >
                        <HiTrash className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          {modalMode === 'edit' && (
            <div className="grid grid-cols-1 gap-3 pt-4 min-[430px]:grid-cols-2">
              <button
                onClick={handleSave}
                className="btn-primary flex-1"
                disabled={saving || uploading}
              >
                {saving || uploading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {uploading ? 'Uploading...' : 'Saving...'}
                  </>
                ) : (
                  <>
                    <HiCheck className="w-4 h-4" />
                    Save Changes
                  </>
                )}
              </button>
              <button
                onClick={closeModal}
                className="btn-outline flex-1"
                disabled={saving}
              >
                <HiXMark className="w-4 h-4" />
                Cancel
              </button>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
